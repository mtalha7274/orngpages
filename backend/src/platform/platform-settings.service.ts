import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import type { Repository } from 'typeorm';
import { PlatformSettingEntity } from '../database/entities';
import { REDIS_CLIENT, REDIS_SUBSCRIBER } from '../redis/redis.module';

/** MCP-FIRST-PLAN MF1.1: every site-wide setting, with its default (used while no row exists). */
export const PLATFORM_SETTING_DEFAULTS = {
  // YOUR-AI-PLAN YA6.2 (YA0.8): the builder's AI chat is off until the admin turns it on (it needs an AI key); owners
  // build through their own AI. The hosted product pins its row (a hosted migration), so this default doesn't move it.
  'builderChat.enabled': false,
  // Admin features (2026-12-07): each feature's switch for everyone (`featureSettingKey`, `ACCOUNT_FEATURES`).
  'feature.mcp.everyone': true,
  'feature.clone.everyone': false,
  'feature.supabase.everyone': false,
  'feature.builtInBackend.everyone': true,
} as const;
export type PlatformSettingKey = keyof typeof PLATFORM_SETTING_DEFAULTS;

/** Another process changed a setting: forget it here too. */
const CHANGED_CHANNEL = 'platform-settings:changed';
const CACHE_MS = 30_000;

/**
 * Site-wide switches (`platform_settings`), read on hot paths (every chat message, `/me`). Each process keeps a value
 * for 30 seconds; a change is announced on Redis so every process (api, worker) drops its copy at once.
 */
@Injectable()
export class PlatformSettingsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PlatformSettingsService.name);
  private readonly cache = new Map<string, { value: unknown; until: number }>();
  private readonly onMessage = (channel: string, key: string): void => {
    if (channel === CHANGED_CHANNEL) this.cache.delete(key);
  };

  constructor(
    @InjectRepository(PlatformSettingEntity)
    private readonly settings: Repository<PlatformSettingEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
  ) {}

  async onModuleInit(): Promise<void> {
    this.subscriber.on('message', this.onMessage);
    await this.subscriber.subscribe(CHANGED_CHANNEL);
  }

  async onModuleDestroy(): Promise<void> {
    this.subscriber.off('message', this.onMessage);
    await this.subscriber.unsubscribe(CHANGED_CHANNEL).catch(() => undefined);
  }

  /** Every setting is a switch for now. */
  async get(key: PlatformSettingKey): Promise<boolean> {
    const cached = this.cache.get(key);
    if (cached && cached.until > Date.now()) {
      return cached.value === true;
    }
    const row = await this.settings.findOne({ where: { key } });
    const value = (row?.value ?? PLATFORM_SETTING_DEFAULTS[key]) === true;
    this.cache.set(key, { value, until: Date.now() + CACHE_MS });
    return value;
  }

  /** The stored row, for the admin (when it last changed). */
  async row(key: PlatformSettingKey): Promise<PlatformSettingEntity | null> {
    return this.settings.findOne({ where: { key } });
  }

  /** Admin only (audited by the caller). Returns the value it had before. */
  async set(key: PlatformSettingKey, value: boolean, updatedBy: string | null): Promise<boolean> {
    const before = await this.get(key);
    await this.settings.upsert({ key, value, updatedAt: new Date(), updatedBy }, ['key']);
    this.cache.delete(key);
    await this.redis.publish(CHANGED_CHANNEL, key).catch((error: unknown) => {
      // The other processes still pick it up within 30 seconds.
      this.logger.warn(`platform.setting.publish_failed key=${key} ${String(error)}`);
    });
    return before;
  }
}
