import {
  AI_ENV_ONLY_KEYS,
  AI_SETTINGS,
  type AdminAiSettingsResponse,
  type AiSettingDef,
  aiSettingKey,
} from '@repo/shared/admin';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { Like, type Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { ConfigValidationError } from '../config/env.schema';
import { PlatformSettingEntity } from '../database/entities';
import { REDIS_CLIENT, REDIS_SUBSCRIBER } from '../redis/redis.module';

/** Another process saved or reset an AI setting: every process reads them again. */
const CHANGED_CHANNEL = 'ai-settings:changed';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const MODELS_CACHE_MS = 10 * 60_000;
const MODELS_TIMEOUT_MS = 5_000;

const BY_KEY = new Map(AI_SETTINGS.map((setting) => [setting.key, setting]));

/**
 * AI-SETTINGS-PLAN AM1: the AI settings our team changes in the admin, kept in `platform_settings` (`ai.<ENV_NAME>`)
 * and laid over the env file's values in every process that uses them (api, worker, sites). The env keeps the defaults; a
 * change reaches every process at once over Redis, and the next model call uses it.
 */
@Injectable()
export class AiSettingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AiSettingsService.name);
  private overrides: Record<string, string> = {};
  private models: { ids: Set<string>; until: number } | null = null;
  private readonly onMessage = (channel: string): void => {
    if (channel === CHANGED_CHANNEL) {
      void this.load().catch((error: unknown) =>
        this.logger.warn(`ai_settings.reload_failed ${String(error)}`),
      );
    }
  };

  constructor(
    private readonly config: AppConfigService,
    @InjectRepository(PlatformSettingEntity)
    private readonly settings: Repository<PlatformSettingEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    // A process that can't read them runs on the env's values rather than not starting (2026-12-08: the apps
    // process's database login can't read platform_settings, and its start failed the release).
    await this.load().catch((error: unknown) =>
      this.logger.error(`ai_settings.load_failed kept the env values: ${String(error)}`),
    );
    this.subscriber.on('message', this.onMessage);
    await this.subscriber.subscribe(CHANGED_CHANNEL);
  }

  async onModuleDestroy(): Promise<void> {
    this.subscriber.off('message', this.onMessage);
    await this.subscriber.unsubscribe(CHANGED_CHANNEL).catch(() => undefined);
  }

  /** Reads every admin value and lays the valid ones over the env. One that no longer parses is skipped and logged. */
  async load(): Promise<void> {
    const rows = await this.settings.find({ where: { key: Like('ai.%') } });
    const values: Record<string, string> = {};
    for (const row of rows) {
      const key = row.key.slice('ai.'.length);
      if (!BY_KEY.has(key) || typeof row.value !== 'string') continue;
      try {
        this.config.check('ai', { ...values, [key]: row.value });
        values[key] = row.value;
      } catch (error) {
        this.logger.error(`ai_settings.invalid key=${key} kept the env value: ${String(error)}`);
      }
    }
    this.overrides = values;
    this.config.setOverlay('ai', values);
  }

  /** The admin's page: every setting with what runs now and the env's default, and the env-only ones, read-only. */
  async list(): Promise<AdminAiSettingsResponse> {
    const rows = await this.settings.find({ where: { key: Like('ai.%') } });
    const updated = new Map(rows.map((row) => [row.key, row.updatedAt.toISOString()]));
    return {
      settings: AI_SETTINGS.map((setting) => {
        const defaultValue = this.config.envValue(setting.key) ?? '';
        const override = this.overrides[setting.key];
        return {
          key: setting.key,
          value: override ?? defaultValue,
          defaultValue,
          overridden: override !== undefined,
          updatedAt:
            override !== undefined ? (updated.get(aiSettingKey(setting.key)) ?? null) : null,
        };
      }),
      envOnly: AI_ENV_ONLY_KEYS.map((key) => ({ key, value: this.config.envValue(key) ?? '' })),
    };
  }

  /** Admin only (audited by the caller). Checks the value as the env would, then a model id against OpenRouter. */
  async set(
    key: string,
    raw: string,
    updatedBy: string | null,
  ): Promise<{ before: string; after: string }> {
    const setting = this.setting(key);
    const value = normalize(setting, raw);
    try {
      this.config.check('ai', { ...this.overrides, [key]: value });
    } catch (error) {
      throw new BadRequestException({
        code: 'INVALID_VALUE',
        message:
          error instanceof ConfigValidationError
            ? `That value doesn't fit ${setting.label}: ${error.problems.join(' ').replace(/\s+/g, ' ')}`
            : `That value doesn't fit ${setting.label}.`,
      });
    }
    if (setting.kind === 'model' && !(setting.allowsNone && value === 'none')) {
      await this.assertModelExists(value);
    }
    const before = this.current(key);
    await this.settings.upsert(
      { key: aiSettingKey(key), value, updatedAt: new Date(), updatedBy },
      ['key'],
    );
    await this.changed();
    return { before, after: value };
  }

  /** Back to the env file's value. */
  async reset(key: string): Promise<{ before: string; after: string }> {
    this.setting(key);
    const before = this.current(key);
    await this.settings.delete({ key: aiSettingKey(key) });
    await this.changed();
    return { before, after: this.config.envValue(key) ?? '' };
  }

  private current(key: string): string {
    return this.overrides[key] ?? this.config.envValue(key) ?? '';
  }

  private setting(key: string): AiSettingDef {
    const setting = BY_KEY.get(key);
    if (!setting)
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'No such AI setting.' });
    return setting;
  }

  private async changed(): Promise<void> {
    await this.load();
    await this.redis.publish(CHANGED_CHANNEL, '1').catch((error: unknown) => {
      // Every other process still has its old copy until it restarts: say so loudly.
      this.logger.error(`ai_settings.publish_failed ${String(error)}`);
    });
  }

  /**
   * A typo in a model id would fail every call on that lane, so a new id must be one OpenRouter lists. When OpenRouter
   * can't be reached, the value is saved anyway (logged): an outage there mustn't stop us switching away from it.
   */
  private async assertModelExists(id: string): Promise<void> {
    const ids = await this.modelIds();
    if (ids && !ids.has(id)) {
      throw new BadRequestException({
        code: 'UNKNOWN_MODEL',
        message: `OpenRouter has no model "${id}". Copy the id from openrouter.ai/models.`,
      });
    }
  }

  private async modelIds(): Promise<Set<string> | null> {
    if (this.models && this.models.until > Date.now()) return this.models.ids;
    try {
      const response = await fetch(OPENROUTER_MODELS_URL, {
        signal: AbortSignal.timeout(MODELS_TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = (await response.json()) as { data?: { id?: unknown }[] };
      const ids = new Set(
        (body.data ?? []).flatMap((model) => (typeof model.id === 'string' ? [model.id] : [])),
      );
      if (ids.size === 0) throw new Error('empty list');
      this.models = { ids, until: Date.now() + MODELS_CACHE_MS };
      return ids;
    } catch (error) {
      this.logger.warn(`ai_settings.models_unreachable ${String(error)}`);
      return null;
    }
  }
}

/** Switches are saved as `true`/`false`, efforts lowercased, the rest as typed. */
function normalize(setting: AiSettingDef, raw: string): string {
  const value = raw.trim();
  if (setting.kind === 'switch') {
    const lower = value.toLowerCase();
    if (lower !== 'true' && lower !== 'false') {
      throw new BadRequestException({ code: 'INVALID_VALUE', message: 'On or off.' });
    }
    return lower;
  }
  if (setting.kind === 'effort') return value.toLowerCase();
  if ((setting.kind === 'whole' || setting.kind === 'decimal') && value !== '') {
    const number = Number(value);
    if (
      !Number.isFinite(number) ||
      (setting.kind === 'whole' && !Number.isInteger(number)) ||
      (setting.min !== undefined && number < setting.min) ||
      (setting.max !== undefined && number > setting.max)
    ) {
      throw new BadRequestException({
        code: 'INVALID_VALUE',
        message: `${setting.label}: a ${setting.kind === 'whole' ? 'whole number' : 'number'} from ${setting.min} to ${setting.max}.`,
      });
    }
  }
  return value;
}
