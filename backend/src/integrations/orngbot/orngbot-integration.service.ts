import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  type ApiKeyScope,
  ApiKeyScopeSchema,
  type ConnectToken,
  hostAllowed,
  ASSISTANT_LIMITS,
  type ProjectChatbot,
  type PublicBot,
} from '@repo/shared/assistant';
import type { Queue } from 'bullmq';
import type { EntityManager, Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import {
  type OrngBotIntegrationOptions,
  ProjectEntity,
  ProjectIntegrationEntity,
} from '../../database/entities';
import { siteOrigin } from '../../projects/live-url';
import { queueSiteRerender } from '../../publishing/project-jobs';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { type MasterKeys, open, parseMasterKeys, seal } from '../../secrets/site-secrets.crypto';
import { type OrngBotRevokeKeyJob, sealedOrngBotKeys } from './key-revocation';
import { ORNGBOT_JOBS, type OrngBotSyncJob } from './jobs';
import { OrngBotApiError, OrngBotClient } from './orngbot.client';

/** The sealed key's name in its additional data (`<projectId>:orngbot:<keyVersion>`). */
const KEY_NAME = 'orngbot';
const DEFAULTS: OrngBotIntegrationOptions = { showPopup: true, syncMemory: true };

export const optionsOf = (row: ProjectIntegrationEntity): OrngBotIntegrationOptions => ({
  ...DEFAULTS,
  ...row.options,
});

/** What the approved key may do. Rows from before "Connect with OrngBot" (a pasted key) were made with every scope. */
export const scopesOf = (row: ProjectIntegrationEntity): ApiKeyScope[] =>
  optionsOf(row).scopes ?? ['memory', 'answers', 'conversations', 'bots'];

type Owned = Pick<ProjectEntity, 'id' | 'userId' | 'status'>;
/** What fitting a bot to the site needs: where the site is served. */
type Placed = Owned & Pick<ProjectEntity, 'slug' | 'customDomain'>;

/**
 * OPEN-SOURCE-PLAN OS0.7: with another server's OrngBot, where its popup loads from (the bot's embed line) and the
 * origins the site's CSP lets it use: the widget host (script, calls, human check) and the logo's host.
 */
export function widgetOf(
  bot: Pick<PublicBot, 'scriptTag' | 'logoUrl'>,
): NonNullable<OrngBotIntegrationOptions['widget']> | null {
  const src = /\bsrc="(https:\/\/[^"]+)"/.exec(bot.scriptTag)?.[1];
  const script = src ? URL.parse(src) : null;
  if (!script) return null;
  const origins = new Set([script.origin]);
  const logo = bot.logoUrl ? URL.parse(bot.logoUrl) : null;
  if (logo?.protocol === 'https:') origins.add(logo.origin);
  return { script: script.href, origins: [...origins] };
}

/** OS0.7: the hosts a project's site answers on, for the bot's allowed domains. */
export function siteHosts(
  project: Pick<ProjectEntity, 'slug' | 'customDomain'>,
  rootDomain: string,
): string[] {
  return [
    `${project.slug}.${rootDomain}`,
    ...(project.customDomain ? [project.customDomain] : []),
  ].map((host) => host.toLowerCase());
}

/**
 * ORNGBOT-APP-PLAN section 7 and ORNGBOT-CONNECT-PLAN OC2: OrngPages as one more platform using OrngBot. The owner
 * connects their own OrngBot account ("Connect with OrngBot", `OrngBotConnectClient`); OrngPages keeps the key they
 * approved, sealed, and through OrngBot's public API only: picks or makes the bot, adds the popup when it renders the
 * site, sends the published pages to the bot's memory and copies its leads into the project's Leads. The bot is the
 * owner's, paid on their OrngBot plan; its look, memory and conversations are managed in OrngBot.
 */
@Injectable()
export class OrngBotIntegrationService {
  private readonly logger = new Logger(OrngBotIntegrationService.name);
  private readonly master: MasterKeys | null;

  constructor(
    private readonly config: AppConfigService,
    @InjectRepository(ProjectIntegrationEntity)
    private readonly integrations: Repository<ProjectIntegrationEntity>,
    @InjectQueue(QUEUE_NAMES.integrations) private readonly queue: Queue,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly publishQueue: Queue,
  ) {
    const { SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT } = this.config.get('secrets');
    this.master = parseMasterKeys(SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT);
  }

  /** OPEN-SOURCE-PLAN OS0.7: another server's OrngBot (`ORNGBOT_URL`, self-hosted: the live one), or null for ours. */
  remote(): string | null {
    return this.config.get('assistant').ORNGBOT_URL?.replace(/\/$/, '') ?? null;
  }

  /** Where OrngBot's public API answers, from this server. */
  baseUrl(): string {
    return (
      this.remote() ??
      this.config.get('assistant').API_INTERNAL_URL ??
      `http://127.0.0.1:${this.config.get('core').API_PORT}`
    ).replace(/\/$/, '');
  }

  /** The OrngBot app, where owners approve and manage their bots. */
  appUrl(): string {
    return this.remote() ?? this.config.get('assistant').ASSISTANT_APP_URL.replace(/\/$/, '');
  }

  /** Whether this server can connect projects to OrngBot: its own, or another server's (OS0.7). */
  available(): boolean {
    return this.config.get('assistant').ASSISTANT_ENABLED || this.remote() !== null;
  }

  find(projectId: string): Promise<ProjectIntegrationEntity | null> {
    return this.integrations.findOne({ where: { projectId, kind: 'orngbot' } });
  }

  /** The approved key, opened. */
  secretOf(row: ProjectIntegrationEntity): string {
    if (!row.ciphertext || !row.iv || !row.authTag || !row.keyVersion) {
      throw new NotFoundException({ code: 'AI_OFF', message: 'Connect OrngBot first.' });
    }
    if (!this.master) throw new Error('SITE_SECRETS_KEYS is not set');
    return open(this.master, row.projectId, KEY_NAME, {
      keyVersion: row.keyVersion,
      iv: row.iv,
      ciphertext: row.ciphertext,
      authTag: row.authTag,
    });
  }

  /** OC2.10: a key sealed into a revoke job (`key-revocation.ts`), opened in the worker. */
  secretOfSealed(sealed: OrngBotRevokeKeyJob): string {
    if (!this.master) throw new Error('SITE_SECRETS_KEYS is not set');
    return open(this.master, sealed.projectId, KEY_NAME, {
      keyVersion: sealed.keyVersion,
      iv: Buffer.from(sealed.iv, 'base64'),
      ciphertext: Buffer.from(sealed.ciphertext, 'base64'),
      authTag: Buffer.from(sealed.authTag, 'base64'),
    });
  }

  /** A client for this project's bot, with the owner's key. */
  clientFor(row: ProjectIntegrationEntity): OrngBotClient {
    return new OrngBotClient(this.baseUrl(), this.secretOf(row));
  }

  /** Runs a call to OrngBot, turning its refusals into messages for the owner. */
  private async call<T>(project: Pick<ProjectEntity, 'id'>, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof OrngBotApiError && error.status < 500 && error.status !== 401) {
        throw new BadRequestException({ code: 'AI_REFUSED', message: error.message });
      }
      if (error instanceof OrngBotApiError && error.status === 401) {
        await this.integrations.update(
          { projectId: project.id, kind: 'orngbot' },
          {
            status: 'key_invalid',
            lastError: 'OrngBot no longer accepts this connection. Connect it again.',
          },
        );
        throw new BadRequestException({
          code: 'AI_KEY_INVALID',
          message: 'OrngBot no longer accepts this connection. Connect it again.',
        });
      }
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.warn(`orngbot.call_failed projectId=${project.id} ${String(error)}`);
      throw new ServiceUnavailableException({
        code: 'AI_UNREACHABLE',
        message: "OrngBot didn't answer. Try again in a minute.",
      });
    }
  }

  /** OC2.4: what the Chatbot tab shows. */
  async state(project: Owned): Promise<ProjectChatbot> {
    const row = await this.find(project.id);
    const connected = Boolean(row?.ciphertext);
    if (!row || !connected) {
      return {
        available: this.available(),
        connected: false,
        botId: null,
        botName: null,
        showPopup: true,
        botStatus: null,
        status: null,
        lastSyncAt: null,
        lastError: null,
        openUrl: `${this.appUrl()}/bots`,
        scopes: [],
        bots: [],
        canMakeBots: false,
      };
    }
    const client = this.clientFor(row);
    const picking = row.status === 'pick_bot' || !row.botId;
    let bot: PublicBot | null = null;
    let bots: PublicBot[] = [];
    let suspended = false;
    try {
      if (picking) bots = await client.bots();
      else bot = await client.bot(row.botId!);
    } catch (error) {
      // The owner revoked the key in OrngBot, or the bot was deleted or moved: show it now, not at the next sync.
      if (error instanceof OrngBotApiError && error.status === 401) {
        row.status = 'key_invalid';
        row.lastError = 'OrngBot no longer accepts this connection. Connect it again.';
        await this.integrations.update(row.id, { status: row.status, lastError: row.lastError });
      } else if (error instanceof OrngBotApiError && error.status === 404 && !picking) {
        await this.markBotGone(project);
        row.status = 'bot_gone';
      } else if (error instanceof OrngBotApiError && error.code === 'account_suspended') {
        // OC2.12: our team stopped the OrngBot account. The popup is already off (OrngBot refuses it); the tab says
        // why instead of "connected". Not stored: it clears by itself once the account is back.
        suspended = true;
      }
    }
    return {
      available: this.available(),
      connected: true,
      botId: picking ? null : row.botId,
      botName: picking ? null : (bot?.name ?? row.botName),
      showPopup: optionsOf(row).showPopup,
      botStatus: bot && bot.status !== 'on' ? bot.status : null,
      status: suspended ? 'suspended' : row.status,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      lastError: row.lastError,
      openUrl: picking ? `${this.appUrl()}/bots` : `${this.appUrl()}/bots/${row.botId}`,
      scopes: scopesOf(row),
      bots: bots.map((b) => ({ id: b.id, name: b.name })),
      canMakeBots: this.canMakeBots(row),
    };
  }

  private canMakeBots(row: ProjectIntegrationEntity): boolean {
    return optionsOf(row).allBots !== false && scopesOf(row).includes('bots');
  }

  /**
   * OC2.2, OC2.3: the owner approved a key on OrngBot. It replaces any earlier one (revoked there by the caller), then
   * the bot: the one this project had if the key still reaches it, the only one it reaches, a new one for the
   * business when it reaches none and may make bots, else the owner picks.
   */
  async connect(project: ProjectEntity, token: ConnectToken): Promise<void> {
    if (!this.master) throw new Error('SITE_SECRETS_KEYS is not set');
    const existing = await this.find(project.id);
    const scopes = ApiKeyScopeSchema.array().parse(
      token.scope.split(' ').filter((scope) => scope.length > 0),
    );
    const client = new OrngBotClient(this.baseUrl(), token.access_token);
    const reachable = await this.call(project, () => client.bots());
    const allBots = token.bot_ids === null;
    let bot: PublicBot | null =
      reachable.find((candidate) => candidate.id === existing?.botId) ??
      (reachable.length === 1 ? reachable[0]! : null);
    if (!bot && reachable.length === 0 && allBots && scopes.includes('bots')) {
      const businessName = (project.siteSettings?.businessName || project.name).trim().slice(0, 80);
      bot = await this.call(project, () => client.createBot({ businessName }));
    }
    const sealed = seal(this.master, project.id, KEY_NAME, token.access_token);
    const row = await this.integrations.save(
      Object.assign(
        existing ?? this.integrations.create({ projectId: project.id, kind: 'orngbot' }),
        {
          keyVersion: sealed.keyVersion,
          iv: sealed.iv,
          ciphertext: sealed.ciphertext,
          authTag: sealed.authTag,
          keyHint: `${token.access_token.slice(0, 9)}••••${token.access_token.slice(-4)}`,
          apiKeyId: token.key_id,
          botId: bot?.id ?? null,
          botPublicId: bot?.publicId ?? '',
          botName: bot?.name ?? '',
          options: {
            showPopup: existing ? optionsOf(existing).showPopup : true,
            syncMemory: true,
            scopes,
            allBots,
          },
          status: bot ? ('ok' as const) : ('pick_bot' as const),
          lastError: null,
          leadsSyncedAt: bot && bot.id === existing?.botId ? existing.leadsSyncedAt : null,
        },
      ),
    );
    await this.integrations.manager.query(
      `UPDATE projects SET capabilities = array_append(capabilities, 'chatbot')
        WHERE id = $1 AND NOT ('chatbot' = ANY(capabilities))`,
      [project.id],
    );
    this.logger.log(
      `orngbot.connected projectId=${project.id} keyId=${token.key_id} bot=${bot?.publicId ?? 'to_pick'}`,
    );
    if (bot) await this.chose(project, row);
  }

  /** OC2.3: the bot the owner picked of those the key reaches; null makes a new one for the business. */
  async pick(project: ProjectEntity, botId: string | null): Promise<ProjectChatbot> {
    const row = await this.requireConnected(project);
    const client = this.clientFor(row);
    let bot: PublicBot;
    if (botId === null) {
      if (!this.canMakeBots(row)) {
        throw new BadRequestException({
          code: 'AI_REFUSED',
          message: "This connection can't make bots. Connect again and allow it, or pick a bot.",
        });
      }
      const businessName = (project.siteSettings?.businessName || project.name).trim().slice(0, 80);
      bot = await this.call(project, () => client.createBot({ businessName }));
    } else {
      const found = (await this.call(project, () => client.bots())).find((b) => b.id === botId);
      if (!found) {
        throw new NotFoundException({
          code: 'bot_not_found',
          message: "This connection doesn't reach that bot.",
        });
      }
      bot = found;
    }
    Object.assign(row, {
      botId: bot.id,
      botPublicId: bot.publicId,
      botName: bot.name,
      status: 'ok' as const,
      lastError: null,
      leadsSyncedAt: null,
    });
    await this.integrations.save(row);
    await this.chose(project, row);
    return this.state(project);
  }

  /** A bot is in place: the popup on the next render and the site's pages into its memory. */
  private async chose(project: Placed, row: ProjectIntegrationEntity): Promise<void> {
    this.logger.log(`orngbot.bot_chosen projectId=${project.id} bot=${row.botPublicId}`);
    await this.fitRemote(project, row);
    await this.rerender(project);
    // The bot learns the site now: the published pages, or the draft's until it's published.
    await this.queueSync(row.projectId);
  }

  /** OC0.3: whether the popup shows on the site. */
  async update(project: ProjectEntity, patch: { showPopup: boolean }): Promise<ProjectChatbot> {
    const row = await this.requireConnected(project);
    if (patch.showPopup !== optionsOf(row).showPopup) {
      row.options = { ...optionsOf(row), showPopup: patch.showPopup };
      await this.integrations.save(row);
      await this.rerender(project);
    }
    return this.state(project);
  }

  /**
   * OC2.5: the connection goes (the caller revokes the key on OrngBot): the popup comes off and syncing stops. The bot
   * and its memory stay in the owner's OrngBot account.
   */
  async disconnect(project: Owned): Promise<void> {
    await this.integrations.delete({ projectId: project.id, kind: 'orngbot' });
    await this.dropCapability(project.id);
    this.logger.log(`orngbot.disconnected projectId=${project.id}`);
    await this.rerender(project);
  }

  async dropCapability(projectId: string): Promise<void> {
    await this.integrations.manager.query(
      `UPDATE projects SET capabilities = array_remove(capabilities, 'chatbot') WHERE id = $1`,
      [projectId],
    );
  }

  private async requireConnected(project: Owned): Promise<ProjectIntegrationEntity> {
    const row = await this.find(project.id);
    if (!row?.ciphertext) {
      throw new NotFoundException({ code: 'AI_OFF', message: 'Connect OrngBot first.' });
    }
    return row;
  }

  // --- The site and the sync jobs ---

  /** BA15.8: the bot was deleted, moved to another account, or is no longer in reach. The popup comes off. */
  async markBotGone(project: Owned): Promise<void> {
    await this.integrations.update(
      { projectId: project.id, kind: 'orngbot' },
      {
        status: 'bot_gone',
        lastError: 'This bot moved to another account or was deleted. Connect OrngBot again.',
      },
    );
    this.logger.log(`orngbot.bot_gone projectId=${project.id}`);
    await this.rerender(project);
  }

  /**
   * OS0.7: with another server's OrngBot, the bot is fitted to the site: the site's hosts join its allowed domains (the
   * popup runs only there; kept with the owner's own, and only when the key may change bots), and where its popup
   * loads from is kept for the render. Returns whether that changed. Never fails the caller: a refusal is logged.
   */
  private async fitRemote(project: Placed, row: ProjectIntegrationEntity): Promise<boolean> {
    if (!this.remote() || !row.botId || !row.ciphertext) return false;
    try {
      const client = this.clientFor(row);
      let bot = await client.bot(row.botId);
      const allowed = bot.allowedDomains;
      if (allowed && scopesOf(row).includes('bots')) {
        const missing = siteHosts(project, this.config.get('core').ROOT_DOMAIN).filter(
          (host) => !hostAllowed(host, allowed),
        );
        if (
          missing.length > 0 &&
          allowed.length + missing.length <= ASSISTANT_LIMITS.allowedDomains
        ) {
          bot = await client.updateBot(row.botId, { allowedDomains: [...allowed, ...missing] });
        } else if (missing.length > 0) {
          this.logger.warn(`orngbot.allowed_domains_full projectId=${project.id}`);
        }
      }
      const widget = widgetOf(bot) ?? undefined;
      const before = optionsOf(row).widget;
      if (JSON.stringify(widget) === JSON.stringify(before)) return false;
      row.options = { ...optionsOf(row), widget };
      await this.integrations.update(row.id, { options: row.options });
      return true;
    } catch (error) {
      this.logger.warn(`orngbot.fit_failed projectId=${project.id} ${String(error)}`);
      return false;
    }
  }

  /** What a render of this project adds: the popup, while a bot is connected and shown. */
  async forRender(
    project: Pick<ProjectEntity, 'id'>,
  ): Promise<
    { publicId: string; frameOrigin: string; script?: string; origins?: string[] } | undefined
  > {
    const row = await this.find(project.id);
    const shown =
      row?.ciphertext &&
      row.botPublicId &&
      optionsOf(row).showPopup &&
      row.status !== 'bot_gone' &&
      row.status !== 'pick_bot';
    if (!row || !shown) return undefined;
    if (this.remote()) {
      // OS0.7: another server's popup, loaded from there; none until the bot was fitted to the site.
      const widget = optionsOf(row).widget;
      return widget
        ? {
            publicId: row.botPublicId,
            frameOrigin: new URL(widget.script).origin,
            script: widget.script,
            origins: widget.origins,
          }
        : undefined;
    }
    // The sites process also checks the key on every popup request (17.5); a stale render shows nothing.
    // SECURITY-FIXES-PLAN SF8.5: the popup frames its human check from the widget host, so the page's CSP allows it.
    return {
      publicId: row.botPublicId,
      frameOrigin: siteOrigin(
        `${this.config.get('assistant').ASSISTANT_WIDGET_LABEL}.${this.config.get('core').ROOT_DOMAIN}`,
        this.config.get('core'),
      ),
    };
  }

  /** After a publish: the pages that just went live go to the bot's memory. */
  async afterPublish(projectId: string): Promise<void> {
    const row = await this.find(projectId);
    if (this.remote() && row?.botId && row.status === 'ok') {
      // OS0.7: the site may have a new address (its slug, a domain): the bot follows it, and the popup comes on.
      const project = await this.integrations.manager.findOne(ProjectEntity, {
        where: { id: projectId },
        select: { id: true, userId: true, status: true, slug: true, customDomain: true },
      });
      if (project && (await this.fitRemote(project, row))) await this.rerender(project);
    }
    if (
      row?.ciphertext &&
      row.botId &&
      optionsOf(row).syncMemory &&
      scopesOf(row).includes('memory') &&
      row.status !== 'key_invalid' &&
      row.status !== 'bot_gone' &&
      row.status !== 'pick_bot'
    )
      await this.queueSync(projectId);
  }

  /**
   * A project moving to another account leaves the old owner's bot behind (PROJECT-SETTINGS MV). Returns the sealed
   * key, for the caller to queue its revoke once the move commits (OC2.10: `queueOrngBotKeyRevokes`).
   */
  static async dropInTx(manager: EntityManager, projectId: string): Promise<OrngBotRevokeKeyJob[]> {
    const keys = await sealedOrngBotKeys(manager, { projectId });
    await manager.delete(ProjectIntegrationEntity, { projectId });
    await manager.query(
      `UPDATE projects SET capabilities = array_remove(capabilities, 'chatbot') WHERE id = $1`,
      [projectId],
    );
    return keys;
  }

  private async queueSync(projectId: string): Promise<void> {
    // One pending sync per project: publishes in a row send the newest pages once.
    await this.queue
      .add(ORNGBOT_JOBS.syncMemory, { projectId } satisfies OrngBotSyncJob, {
        jobId: `${ORNGBOT_JOBS.syncMemory}-${projectId}`,
        delay: 2_000,
        attempts: 3,
        backoff: { type: 'exponential', delay: 30_000 },
        removeOnComplete: true,
        removeOnFail: true,
      })
      .catch((error: unknown) =>
        this.logger.warn(`orngbot.sync_queue_failed projectId=${projectId} ${String(error)}`),
      );
  }

  private async rerender(project: Pick<ProjectEntity, 'id' | 'status'>): Promise<void> {
    if (project.status !== 'PUBLISHED') return;
    await queueSiteRerender(this.publishQueue, project.id, { force: true }).catch(
      (error: unknown) =>
        this.logger.warn(`orngbot.rerender_failed projectId=${project.id} ${String(error)}`),
    );
  }
}
