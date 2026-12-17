import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ASSISTANT_PRODUCT_NAME, PRODUCT_NAME } from '@repo/shared';
import {
  type ChatbotConnectFinish,
  type ChatbotConnectResult,
  type ConnectToken,
  ConnectTokenSchema,
} from '@repo/shared/assistant';
import type Redis from 'ioredis';
import type { Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import { PlatformSettingEntity, ProjectEntity } from '../../database/entities';
import { REDIS_CLIENT } from '../../redis/redis.module';
import type { OrngBotRevokeKeyJob } from './key-revocation';
import { OrngBotIntegrationService } from './orngbot-integration.service';

/** `platform_settings` key: OrngPages' registration with OrngBot (OC2.1). */
const CLIENT_SETTING = 'orngbot.connectClient';
/** How long the owner has to approve on OrngBot. */
const CONNECT_TTL_S = 15 * 60;
const TIMEOUT_MS = 15_000;
/** OC0.1: OrngPages asks for everything; the owner may narrow it on OrngBot's approval page. */
const ASKED_SCOPES = 'memory answers conversations bots';

interface StoredClient {
  clientId: string;
  redirectUri: string;
  issuer: string;
}

interface PendingConnect {
  projectId: string;
  userId: string;
  verifier: string;
}

const stateKey = (state: string) => `orngpages:orngbot-connect:${state}`;

/**
 * ORNGBOT-CONNECT-PLAN OC2.1, OC2.2, OC2.5: OrngPages' side of "Connect with OrngBot", the same OAuth flow any other
 * platform uses: it registers itself once, sends the owner to OrngBot's approval page with PKCE, swaps the code for
 * the owner's key, and gives the key back on disconnect. Never imports `backend/src/assistant`.
 */
@Injectable()
export class OrngBotConnectClient {
  private readonly logger = new Logger(OrngBotConnectClient.name);

  constructor(
    private readonly config: AppConfigService,
    private readonly integration: OrngBotIntegrationService,
    @InjectRepository(PlatformSettingEntity)
    private readonly settings: Repository<PlatformSettingEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  private redirectUri(): string {
    return `${this.config.get('core').APP_URL.replace(/\/$/, '')}/connect/chatbot/callback`;
  }

  /** Registration takes JSON (RFC 7591); the token and revoke endpoints take a form (RFC 6749, RFC 7009). */
  private async post(
    path: 'register' | 'token' | 'revoke',
    body: Record<string, string | string[]>,
  ): Promise<Response> {
    const json = path === 'register';
    return fetch(`${this.integration.baseUrl()}/api/v1/public/oauth/${path}`, {
      method: 'POST',
      headers: { 'Content-Type': json ? 'application/json' : 'application/x-www-form-urlencoded' },
      body: json
        ? JSON.stringify(body)
        : new URLSearchParams(body as Record<string, string>).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  }

  /** OC2.1: OrngPages' `client_id` at OrngBot, registered on first use and again when its address changes. */
  async clientId(): Promise<string> {
    const issuer = this.integration.appUrl();
    const redirectUri = this.redirectUri();
    const row = await this.settings.findOne({ where: { key: CLIENT_SETTING } });
    const stored = row?.value as StoredClient | undefined;
    if (stored?.redirectUri === redirectUri && stored.issuer === issuer) return stored.clientId;
    const appUrl = this.config.get('core').APP_URL;
    const res = await this.post('register', {
      // OPEN-SOURCE-PLAN OS0.7: another server's OrngBot keeps the product's own name for the hosted product, so a
      // self-hosted install names itself by its address, which the owner sees on OrngBot's approval page.
      client_name: this.integration.remote()
        ? `${PRODUCT_NAME} (${new URL(appUrl).host})`.slice(0, 80)
        : PRODUCT_NAME,
      redirect_uris: [redirectUri],
      token_endpoint_auth_method: 'none',
      ...(appUrl.startsWith('https://') ? { client_uri: appUrl } : {}),
    }).catch(() => null);
    const json = (await res?.json().catch(() => null)) as { client_id?: string } | null;
    if (!res?.ok || !json?.client_id) {
      this.logger.warn(`orngbot.connect_register_failed status=${res?.status ?? 'unreachable'}`);
      throw new ServiceUnavailableException({
        code: 'AI_UNREACHABLE',
        message: `${ASSISTANT_PRODUCT_NAME} didn't answer. Try again in a minute.`,
      });
    }
    const value: StoredClient = { clientId: json.client_id, redirectUri, issuer };
    await this.settings.save({
      key: CLIENT_SETTING,
      value,
      updatedAt: new Date(),
      updatedBy: null,
    });
    this.logger.log(`orngbot.connect_registered clientId=${json.client_id}`);
    return json.client_id;
  }

  /** OC2.2: OrngBot's approval page for this project, with a state and PKCE kept for the way back. */
  async start(project: ProjectEntity, userId: string): Promise<{ url: string }> {
    if (!this.integration.available()) {
      throw new ServiceUnavailableException({
        code: 'AI_UNAVAILABLE',
        message: `${ASSISTANT_PRODUCT_NAME} isn't available on this server.`,
      });
    }
    const clientId = await this.clientId();
    const verifier = randomBytes(32).toString('base64url');
    const state = randomBytes(24).toString('base64url');
    const pending: PendingConnect = { projectId: project.id, userId, verifier };
    await this.redis.set(stateKey(state), JSON.stringify(pending), 'EX', CONNECT_TTL_S);
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: this.redirectUri(),
      state,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      scope: ASKED_SCOPES,
      // OC1.9: names the key after the project, so the owner can tell keys apart on OrngBot's Developers page.
      key_label: project.name.slice(0, 60),
    });
    return {
      url: `${this.integration.appUrl()}/api/v1/public/oauth/authorize?${params.toString()}`,
    };
  }

  /** OC2.2: back from OrngBot. Approved: the code for the key, and the project connected with it. */
  async finish(userId: string, input: ChatbotConnectFinish): Promise<ChatbotConnectResult> {
    const raw = await this.redis.getdel(stateKey(input.state));
    const pending = raw ? (JSON.parse(raw) as PendingConnect) : null;
    if (!pending || pending.userId !== userId) {
      throw new BadRequestException({
        code: 'CONNECT_EXPIRED',
        message: 'This connection took too long or was already used. Connect again.',
      });
    }
    const project = await this.projects.findOne({
      where: { id: pending.projectId, userId },
    });
    if (!project || project.deletedAt) throw new NotFoundException();
    // OC2.12: RFC 9207. OrngBot names itself in every answer; one that doesn't, or names another server, isn't from the
    // OrngBot this request went to (a mix-up), so its code is never sent anywhere.
    const expected = this.integration.appUrl();
    if (input.iss !== expected) {
      this.logger.warn(
        `orngbot.connect_issuer_mismatch projectId=${project.id} iss=${JSON.stringify(input.iss ?? null)}`,
      );
      // ORNGBOT-REBRAND-PLAN BR1.5: a server that moved (the old address redirects) names its new address. Say which
      // setting to change rather than failing without a reason; the code still isn't sent anywhere.
      const moved = this.integration.remote() && validHttpsOrigin(input.iss);
      throw new BadRequestException({
        code: 'CONNECT_FAILED',
        message: moved
          ? `${ASSISTANT_PRODUCT_NAME} answered from ${moved}, not ${expected}. Set CHATBOT_URL=${moved} in .env, restart, and connect again.`
          : `That answer didn't come from ${ASSISTANT_PRODUCT_NAME}. Connect again.`,
      });
    }
    if (input.error || !input.code) return { projectId: project.id, connected: false };

    const res = await this.post('token', {
      grant_type: 'authorization_code',
      code: input.code,
      code_verifier: pending.verifier,
      client_id: await this.clientId(),
      redirect_uri: this.redirectUri(),
    }).catch(() => null);
    const token = ConnectTokenSchema.safeParse(await res?.json().catch(() => null));
    if (!res?.ok || !token.success) {
      this.logger.warn(
        `orngbot.connect_token_failed projectId=${project.id} status=${res?.status}`,
      );
      throw new BadRequestException({
        code: 'CONNECT_FAILED',
        message: `${ASSISTANT_PRODUCT_NAME} didn't accept the connection. Connect again.`,
      });
    }
    // A reconnect replaces the key: the one before goes back to OrngBot, but only once the new one is in place, so a
    // failed reconnect leaves the working connection as it was.
    const before = await this.integration.find(project.id);
    const oldKey = before?.ciphertext ? this.integration.secretOf(before) : null;
    try {
      await this.integration.connect(project, token.data);
    } catch (error) {
      await this.revoke(token.data.access_token);
      throw error;
    }
    if (oldKey && oldKey !== token.data.access_token) await this.revoke(oldKey);
    return { projectId: project.id, connected: true };
  }

  /** OC2.5: disconnect gives the key back to OrngBot first, then the project lets go of the bot. */
  async disconnect(project: ProjectEntity): Promise<void> {
    const row = await this.integration.find(project.id);
    if (row?.ciphertext) await this.revoke(this.integration.secretOf(row));
    await this.integration.disconnect(project);
  }

  /** RFC 7009: best effort; a key OrngBot doesn't know is gone already. */
  private async revoke(key: ConnectToken['access_token']): Promise<void> {
    try {
      await this.giveBack(key);
    } catch (error) {
      this.logger.warn(`orngbot.connect_revoke_failed ${String(error)}`);
    }
  }

  /** OC2.10 (worker): a key let go of in a move, a purge or an account deletion. Throws while OrngBot can't take it,
   * so the job tries again. */
  async revokeSealed(sealed: OrngBotRevokeKeyJob): Promise<void> {
    await this.giveBack(this.integration.secretOfSealed(sealed));
    this.logger.log(`orngbot.connect_key_given_back projectId=${sealed.projectId}`);
  }

  /** OrngBot answers 200 for any key it no longer has (RFC 7009 2.2), so anything else is worth another try. */
  private async giveBack(key: string): Promise<void> {
    const res = await this.post('revoke', { token: key, client_id: await this.clientId() });
    if (!res.ok) throw new Error(`${ASSISTANT_PRODUCT_NAME} answered ${res.status}`);
  }
}

/** An `https://` origin (nothing after the host), or null. */
function validHttpsOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.origin === value.replace(/\/$/, '') ? url.origin : null;
  } catch {
    return null;
  }
}
