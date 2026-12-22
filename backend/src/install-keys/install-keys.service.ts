import {
  INSTALL_SERVICES,
  type InstallKeyDef,
  type InstallKeysResponse,
  type InstallKeyTestResult,
  type InstallServiceId,
} from '@repo/shared';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { App } from 'octokit';
import { Like, type Repository } from 'typeorm';
import type { z } from 'zod';
import { AI_PROVIDER } from '../ai/providers/active';
import { AppConfigService } from '../config/app-config.service';
import { type EnvGroupName, envGroups } from '../config/env.schema';
import { PlatformSettingEntity } from '../database/entities';
import type { MailTransport } from '../mail/mail-transport';
import { MAIL_TRANSPORT } from '../mail/mail.tokens';
import { REDIS_CLIENT, REDIS_SUBSCRIBER } from '../redis/redis.module';
import { type MasterKeys, open, parseMasterKeys, seal } from '../secrets/site-secrets.crypto';

/** Another process saved or cleared a key: every process reads them again. */
const CHANGED_CHANNEL = 'install-keys:changed';
const PREFIX = 'keys.';
/** Bound into each value's authenticated data, so a value can't be passed off as a project's site secret. */
const SCOPE = 'install';
const TEST_TIMEOUT_MS = 8_000;

/** Which env group declares each key (its schema checks a value before it's saved). */
const GROUP_OF: Record<InstallServiceId, EnvGroupName> = {
  ai: 'ai',
  email: 'mail',
  photos: 'stock',
  google: 'auth',
  github: 'github',
  supabase: 'supabase',
};

const KEYS = new Map<string, { def: InstallKeyDef; service: InstallServiceId }>(
  INSTALL_SERVICES.flatMap((service) =>
    service.keys.map((def) => [def.name, { def, service: service.id }] as const),
  ),
);

/** A saved key, as `platform_settings.value` holds it. The preview is what the page may show of it. */
interface StoredKey {
  keyVersion: string;
  iv: string;
  ciphertext: string;
  authTag: string;
  preview: string;
}

function previewOf(def: InstallKeyDef, value: string): string {
  if (!def.secret) return value;
  // A PEM key ends in its footer: show the end of the key itself.
  const body = def.multiline
    ? value.replaceAll(/-----[^-]+-----/g, '').replaceAll(/\s/g, '')
    : value;
  return body.slice(-4);
}

/**
 * OPEN-SOURCE-PLAN OS0.11, OS2.2.2: the optional services' keys a self-hosted owner saves on the Keys page. Kept in
 * `platform_settings` (`keys.<ENV_NAME>`), encrypted with the site secrets' master key (AES-256-GCM, DY4.1), and used
 * only where the env leaves the key unset: the env wins. Every process that reads keys (api, worker, sites) loads them
 * at start and again when one changes, over Redis. Off on the hosted product, which keeps its keys in the env.
 */
@Injectable()
export class InstallKeysService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstallKeysService.name);
  private readonly master: MasterKeys | null;
  private stored = new Map<string, StoredKey>();
  private readonly onMessage = (channel: string): void => {
    if (channel === CHANGED_CHANNEL) {
      void this.load().catch((error: unknown) =>
        this.logger.warn(`install_keys.reload_failed ${String(error)}`),
      );
    }
  };

  constructor(
    private readonly config: AppConfigService,
    @InjectRepository(PlatformSettingEntity)
    private readonly settings: Repository<PlatformSettingEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(REDIS_SUBSCRIBER) private readonly subscriber: Redis,
    // Not in the sites process, which sends no email; the Test button runs on the api.
    @Optional() @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport | null,
  ) {
    const { SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT } = config.get('secrets');
    this.master = parseMasterKeys(SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT);
  }

  private get enabled(): boolean {
    return this.config.get('core').SINGLE_OWNER;
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) return;
    // A process that can't read them runs on the env's keys rather than not starting.
    await this.load().catch((error: unknown) =>
      this.logger.error(`install_keys.load_failed kept the env's keys: ${String(error)}`),
    );
    this.subscriber.on('message', this.onMessage);
    await this.subscriber.subscribe(CHANGED_CHANNEL);
  }

  async onModuleDestroy(): Promise<void> {
    if (!this.enabled) return;
    this.subscriber.off('message', this.onMessage);
    await this.subscriber.unsubscribe(CHANGED_CHANNEL).catch(() => undefined);
  }

  /** Reads every saved key and hands the ones that open to the config, under the env's. */
  async load(): Promise<void> {
    const rows = await this.settings.find({ where: { key: Like(`${PREFIX}%`) } });
    const stored = new Map<string, StoredKey>();
    const values: Record<string, string> = {};
    for (const row of rows) {
      const name = row.key.slice(PREFIX.length);
      if (!KEYS.has(name)) continue;
      const value = row.value as StoredKey;
      stored.set(name, value);
      const opened = this.open(name, value);
      if (opened !== null) values[name] = opened;
    }
    this.stored = stored;
    this.config.setFallbacks(values);
  }

  /** The Keys page: every service, whether it's on, and where each key comes from. */
  state(): InstallKeysResponse {
    return {
      canStore: this.master !== null,
      services: INSTALL_SERVICES.map((service) => {
        const keys = service.keys.map((def) => {
          const env = this.envValue(def.name);
          if (env) return { name: def.name, source: 'env' as const, preview: previewOf(def, env) };
          const saved = this.stored.get(def.name);
          return saved
            ? { name: def.name, source: 'app' as const, preview: saved.preview }
            : { name: def.name, source: null, preview: null };
        });
        return { id: service.id, ready: keys.every((key) => key.source !== null), keys };
      }),
    };
  }

  async set(name: string, raw: string, by: string): Promise<InstallKeysResponse> {
    const entry = this.entry(name);
    if (!this.master) {
      throw new ConflictException({
        code: 'NO_MASTER_KEY',
        message: 'Set SITE_SECRETS_KEYS in the env to save keys here, or put this key in the env.',
      });
    }
    if (this.envValue(name)) {
      throw new ConflictException({
        code: 'SET_IN_ENV',
        message: `${name} is set in the environment, which wins. Change it there.`,
      });
    }
    const value = entry.def.multiline ? raw.replaceAll('\r\n', '\n').trim() : raw.trim();
    // The key's own schema in the core's group (the rest of the group isn't this key's business).
    const schema = (envGroups[GROUP_OF[entry.service]] as unknown as z.ZodObject).shape[name];
    const checked = schema?.safeParse(value);
    if (checked && !checked.success) {
      throw new BadRequestException({
        code: 'INVALID_KEY',
        message: `${entry.def.label}: ${checked.error.issues[0]?.message ?? 'not a valid value'}`,
      });
    }
    const sealed = seal(this.master, SCOPE, name, value);
    const stored: StoredKey = {
      keyVersion: sealed.keyVersion,
      iv: sealed.iv.toString('base64'),
      ciphertext: sealed.ciphertext.toString('base64'),
      authTag: sealed.authTag.toString('base64'),
      preview: previewOf(entry.def, value),
    };
    await this.settings.save({
      key: `${PREFIX}${name}`,
      value: stored,
      updatedAt: new Date(),
      updatedBy: by,
    });
    await this.changed();
    return this.state();
  }

  async clear(name: string): Promise<InstallKeysResponse> {
    this.entry(name);
    await this.settings.delete({ key: `${PREFIX}${name}` });
    await this.changed();
    return this.state();
  }

  /** The Test button: one cheap call with the keys in use now. `to` is the owner's address, for the email test. */
  async test(service: InstallServiceId, to: string): Promise<InstallKeyTestResult> {
    const def = INSTALL_SERVICES.find((candidate) => candidate.id === service);
    if (!def?.testable) throw new NotFoundException();
    const state = this.state().services.find((candidate) => candidate.id === service);
    if (!state?.ready) return { ok: false, message: 'Add every key first.' };
    try {
      return await this.run(service, to);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : String(error) };
    }
  }

  private async run(service: InstallServiceId, to: string): Promise<InstallKeyTestResult> {
    const signal = AbortSignal.timeout(TEST_TIMEOUT_MS);
    switch (service) {
      case 'ai': {
        const key = this.config.get('ai').AI_API_KEY ?? '';
        const response = await fetch(`${AI_PROVIDER.openAiCompatible.baseURL}/key`, {
          headers: { Authorization: `Bearer ${key}` },
          signal,
        });
        return response.ok
          ? { ok: true, message: `${AI_PROVIDER.label} accepted the key.` }
          : { ok: false, message: `${AI_PROVIDER.label} refused the key (${response.status}).` };
      }
      case 'email':
        if (!this.mail) throw new Error('Email is sent from the api process.');
        await this.mail.send({
          to,
          subject: 'Your email is set up',
          text: 'This test came from your Keys page. Lead alerts and your apps’ emails will send like this.',
          html: '<p>This test came from your Keys page. Lead alerts and your apps’ emails will send like this.</p>',
        });
        return { ok: true, message: `Sent a test email to ${to}.` };
      case 'photos': {
        const response = await fetch('https://api.pexels.com/v1/search?query=coffee&per_page=1', {
          headers: { Authorization: this.config.get('stock').PEXELS_API_KEY ?? '' },
          signal,
        });
        return response.ok
          ? { ok: true, message: 'Pexels accepted the key.' }
          : { ok: false, message: `Pexels refused the key (${response.status}).` };
      }
      case 'github': {
        const env = this.config.get('github');
        const app = new App({
          appId: env.GITHUB_APP_ID ?? '',
          privateKey: env.GITHUB_APP_PRIVATE_KEY ?? '',
        });
        const { data } = await app.octokit.request('GET /app', { request: { signal } });
        return {
          ok: true,
          message: `Signed in as the GitHub App “${data?.name ?? env.GITHUB_APP_SLUG}”.`,
        };
      }
      default:
        throw new NotFoundException();
    }
  }

  private entry(name: string): { def: InstallKeyDef; service: InstallServiceId } {
    const entry = KEYS.get(name);
    if (!entry) throw new NotFoundException(`No key called ${name}.`);
    return entry;
  }

  private envValue(name: string): string | undefined {
    const value = this.config.envValue(name);
    return value?.trim() ? value : undefined;
  }

  private open(name: string, stored: StoredKey): string | null {
    if (!this.master) return null;
    try {
      return open(this.master, SCOPE, name, {
        keyVersion: stored.keyVersion,
        iv: Buffer.from(stored.iv, 'base64'),
        ciphertext: Buffer.from(stored.ciphertext, 'base64'),
        authTag: Buffer.from(stored.authTag, 'base64'),
      });
    } catch (error) {
      this.logger.error(`install_keys.open_failed name=${name} ${String(error)}`);
      return null;
    }
  }

  private async changed(): Promise<void> {
    await this.load();
    await this.redis.publish(CHANGED_CHANNEL, '1').catch((error: unknown) => {
      this.logger.error(`install_keys.publish_failed ${String(error)}`);
    });
  }
}
