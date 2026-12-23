import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SignInEmails } from '@repo/shared/backend';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Not, type Repository } from 'typeorm';
import { API_PREFIX } from '../../common/api-prefix';
import { AppConfigService } from '../../config/app-config.service';
import { ProjectBackendEntity } from '../../database/entities';
import { mailReady } from '../../mail/mail-transport';
import { describeSupabaseError, type SupabaseApi } from './supabase-api';
import { SupabaseAppService } from './supabase-app.service';
import { SupabaseConnectionsService } from './supabase-connections.service';

export type AuthConfig = Record<string, unknown>;

export const EMAIL_HOOK_PATH = 'integrations/supabase/emails';
/** Supabase's own ceiling for the whole project, per hour. Ours are per address and per project (`accept`). */
const EMAILS_PER_HOUR = 100;
/** Standard Webhooks: an older one is a replay. */
const SIGNATURE_AGE_SECONDS = 5 * 60;

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/**
 * EXTERNAL-BACKEND-PLAN EB6.3: Supabase's own sender is for trying things out (2 emails an hour, in Supabase's name;
 * it does reach addresses outside the organization, 2026-12-22), so we send the app's: Supabase calls our address
 * for each one. Only where nobody set up emails: an owner's own hook or mail
 * server stays. Its secret is made from our master key, so there's nothing to store.
 */
@Injectable()
export class SupabaseEmailsService {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly app: SupabaseAppService,
    private readonly connections: SupabaseConnectionsService,
    private readonly config: AppConfigService,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
  ) {}

  /** This server can send email, and Supabase can reach it. */
  get possible(): boolean {
    const url = new URL(this.publicUrl);
    return (
      url.protocol === 'https:' &&
      !/^(localhost|127\.|\[::1\])/.test(url.host) &&
      this.app.master !== null &&
      mailReady(this.config.get('mail'))
    );
  }

  /** Where Supabase reaches this api: its own address, unless that isn't on the internet. */
  private get publicUrl(): string {
    return this.config.get('supabase').SUPABASE_EMAILS_URL ?? this.config.get('core').API_URL;
  }

  private get root(): string {
    return `${this.publicUrl.replace(/\/+$/, '')}/${API_PREFIX}/${EMAIL_HOOK_PATH}/`;
  }

  /** The key version is in the address, so a new master key shows and the daily check sets the hook again. */
  private address(backendId: string): string {
    return `${this.root}${backendId}?v=${this.app.require().master.current}`;
  }

  /** The backend a hook of ours calls for; null for someone else's. */
  private backendIn(uri: string): string | null {
    return uri.startsWith(this.root) ? (uri.slice(this.root.length).split('?')[0] ?? null) : null;
  }

  private secret(backendId: string, version: string): Buffer | null {
    const key = this.app.master?.keys.get(version);
    return key
      ? createHmac('sha256', key).update(`supabase-email-hook:${backendId}`).digest()
      : null;
  }

  /** Who sends this project's sign-in emails. */
  static sender(now: AuthConfig, ours: (uri: string) => boolean): SignInEmails {
    if (now.hook_send_email_enabled === true) {
      return ours(text(now.hook_send_email_uri)) ? 'us' : 'own';
    }
    return text(now.smtp_host) ? 'own' : 'supabase';
  }

  senderOf(now: AuthConfig): SignInEmails {
    return SupabaseEmailsService.sender(now, (uri) => this.backendIn(uri) !== null);
  }

  /**
   * Has Supabase ask us for its emails. `start`: sign-in was just set up. Later only a hook of ours that is out of date
   * is set again: one the owner switched off on Supabase stays off. Best effort, on its own: sign-in works without it,
   * and the Supabase page and the publish check say who sends.
   */
  async take(
    api: SupabaseApi,
    backend: ProjectBackendEntity,
    now: AuthConfig,
    start: boolean,
  ): Promise<void> {
    try {
      const patch = await this.patch(now, backend, start);
      if (!patch) return;
      await api.updateAuthConfig(backend.ref, patch);
    } catch (error) {
      this.logger.warn(
        `supabase.email_hook_failed projectId=${backend.projectId} ${describeSupabaseError(error)}`,
      );
      return;
    }
    await this.raiseLimit(api, backend.ref, now);
  }

  private async patch(
    now: AuthConfig,
    backend: ProjectBackendEntity,
    start: boolean,
  ): Promise<AuthConfig | null> {
    if (!this.possible) return null;
    const sender = this.senderOf(now);
    if (sender === 'own' || (sender === 'supabase' && !start)) return null;
    if (sender === 'us') {
      const uri = text(now.hook_send_email_uri);
      if (uri === this.address(backend.id)) return null;
      const holder = this.backendIn(uri)!;
      // Another project on the same Supabase project holds it: emails find their app either way.
      if (holder !== backend.id && (await this.holds(holder, backend.ref))) return null;
    }
    return this.fields(backend.id);
  }

  private fields(backendId: string): AuthConfig {
    const { current } = this.app.require().master;
    return {
      hook_send_email_enabled: true,
      hook_send_email_uri: this.address(backendId),
      hook_send_email_secrets: `v1,whsec_${this.secret(backendId, current)!.toString('base64')}`,
    };
  }

  /** Supabase starts with a couple of emails an hour. Best effort: some plans may refuse it. */
  private async raiseLimit(api: SupabaseApi, ref: string, now: AuthConfig): Promise<void> {
    if (Number(now.rate_limit_email_sent ?? 0) >= EMAILS_PER_HOUR) return;
    try {
      await api.updateAuthConfig(ref, { rate_limit_email_sent: EMAILS_PER_HOUR });
    } catch (error) {
      this.logger.warn(`supabase.email_limit_failed ${describeSupabaseError(error)}`);
    }
  }

  private holds(id: string, ref: string): Promise<boolean> {
    return /^[0-9a-f-]{36}$/.test(id)
      ? this.backends.exists({ where: { id, ref } })
      : Promise.resolve(false);
  }

  /**
   * Before we let go of a backend: Supabase stops calling us, or calls for the other project on it. Best effort:
   * with the approval gone there's nothing we can change.
   */
  async putBack(backend: ProjectBackendEntity): Promise<void> {
    if (!backend.connectionId || !this.app.available) return;
    try {
      await this.connections.use(backend.connectionId, async (api) => {
        const now = await api.authConfig(backend.ref);
        const holder = this.backendIn(text(now.hook_send_email_uri));
        if (now.hook_send_email_enabled !== true || holder !== backend.id) return;
        const other = await this.backends.findOne({
          where: { ref: backend.ref, id: Not(backend.id), connectionId: Not(IsNull()) },
        });
        await api.updateAuthConfig(
          backend.ref,
          other ? this.fields(other.id) : { hook_send_email_enabled: false },
        );
      });
    } catch (error) {
      this.logger.warn(
        `supabase.emails_put_back_failed projectId=${backend.projectId} ${describeSupabaseError(error)}`,
      );
    }
  }

  /** Standard Webhooks: HMAC over `<id>.<timestamp>.<body>`, with any master key still in use. */
  verify(
    backendId: string,
    input: { id: string; timestamp: string; signature: string; rawBody: Buffer },
    now = Date.now(),
  ): boolean {
    const at = Number(input.timestamp);
    if (!input.id || !Number.isInteger(at)) return false;
    if (Math.abs(now / 1000 - at) > SIGNATURE_AGE_SECONDS) return false;
    const given = input.signature
      .split(' ')
      .filter((entry) => entry.startsWith('v1,'))
      .map((entry) => Buffer.from(entry.slice('v1,'.length), 'base64'));
    return [...(this.app.master?.keys.keys() ?? [])].some((version) => {
      const expected = createHmac('sha256', this.secret(backendId, version)!)
        .update(`${input.id}.${input.timestamp}.`)
        .update(input.rawBody)
        .digest();
      return given.some((one) => one.length === expected.length && timingSafeEqual(one, expected));
    });
  }
}
