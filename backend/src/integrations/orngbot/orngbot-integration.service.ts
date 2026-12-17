import { InjectQueue } from '@nestjs/bullmq';
import { assistantWidgetHost, remoteChatbotUrl } from '../../config/assistant-hosts';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import {
  type ApiKeyScope,
  ApiKeyScopeSchema,
  type ChatbotBot,
  type ConnectToken,
  hostAllowed,
  ORNGBOT_ALLOWED_DOMAINS,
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
import { externalPrefix, ORNGBOT_JOBS, type OrngBotSyncJob } from './jobs';
import { OrngBotApiError, OrngBotClient } from './orngbot.client';

/** The sealed key's name in its additional data (`<projectId>:orngbot:<keyVersion>`). */
const KEY_NAME = 'orngbot';
const DEFAULTS: OrngBotIntegrationOptions = { showPopup: true, syncMemory: true };
const KEY_INVALID = `${ASSISTANT_PRODUCT_NAME} no longer accepts this connection. Connect it again.`;
const UNREACHABLE = `${ASSISTANT_PRODUCT_NAME} didn’t answer. Try again in a minute.`;
const BOT_LIMIT = `Your ${ASSISTANT_PRODUCT_NAME} plan has no room for another bot. Use one of your bots, or choose a bigger plan in ${ASSISTANT_PRODUCT_NAME}.`;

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

/**
 * OC2.13: from when a bot's leads are copied into the project's Leads. The same bot keeps its place; a bot made for
 * this project has none yet; a bot that already existed (it may answer on another site) starts from now, so its old
 * leads don't land in this project.
 */
function leadsFrom(
  bot: Pick<PublicBot, 'id'> | null,
  before: Pick<ProjectIntegrationEntity, 'botId' | 'leadsSyncedAt'> | null,
  made: boolean,
): Date | null {
  if (!bot) return null;
  if (before && bot.id === before.botId) return before.leadsSyncedAt;
  return made ? null : new Date();
}

const choice = (bot: PublicBot): Omit<ChatbotBot, 'alsoOn'> => ({
  id: bot.id,
  name: bot.name,
  status: bot.status,
  needsPlan: bot.needsPlan ?? false,
});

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
    const { CHATBOT_URL, ORNGBOT_URL } = this.config.get('assistant');
    if (ORNGBOT_URL && !CHATBOT_URL) {
      // ORNGBOT-REBRAND-PLAN BR1.5: the old name still works; the new one is what the docs and defaults say.
      this.logger.warn('ORNGBOT_URL is renamed CHATBOT_URL: rename it in .env');
    }
  }

  /** OPEN-SOURCE-PLAN OS0.7: another server's chatbot (`CHATBOT_URL`, self-hosted: the live one), or null for ours. */
  remote(): string | null {
    return remoteChatbotUrl(this.config.get('assistant'));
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
      throw new NotFoundException({
        code: 'AI_OFF',
        message: `Connect ${ASSISTANT_PRODUCT_NAME} first.`,
      });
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
      if (error instanceof OrngBotApiError && error.code === 'bot_limit') {
        throw new BadRequestException({ code: 'BOT_LIMIT', message: BOT_LIMIT });
      }
      if (error instanceof OrngBotApiError && error.status < 500 && error.status !== 401) {
        throw new BadRequestException({ code: 'AI_REFUSED', message: error.message });
      }
      if (error instanceof OrngBotApiError && error.status === 401) {
        await this.integrations.update(
          { projectId: project.id, kind: 'orngbot' },
          {
            status: 'key_invalid',
            lastError: KEY_INVALID,
          },
        );
        throw new BadRequestException({ code: 'AI_KEY_INVALID', message: KEY_INVALID });
      }
      if (error instanceof ServiceUnavailableException) throw error;
      this.logger.warn(`orngbot.call_failed projectId=${project.id} ${String(error)}`);
      throw new ServiceUnavailableException({ code: 'AI_UNREACHABLE', message: UNREACHABLE });
    }
  }

  /**
   * OC2.4, OC2.13: what the Chatbot tab shows. One call lists the bots the key reaches: the connected one's status
   * comes from it, and the rest are what the owner may switch to.
   */
  async state(
    project: Owned,
    viewer: { owner: boolean } = { owner: true },
  ): Promise<ProjectChatbot> {
    const row = await this.find(project.id);
    const plansUrl = `${this.appUrl()}/plans`;
    if (!row?.ciphertext) {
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
        needsPlan: false,
        plansUrl,
        learning: false,
      };
    }
    const picking = row.status === 'pick_bot' || !row.botId;
    let listed: PublicBot[] | null = null;
    let suspended = false;
    let unreachable = false;
    try {
      listed = await this.clientFor(row).bots();
    } catch (error) {
      if (error instanceof OrngBotApiError && error.status === 401) {
        // The owner revoked the key in OrngBot: show it now, not at the next sync.
        row.status = 'key_invalid';
        row.lastError = KEY_INVALID;
        await this.integrations.update(row.id, { status: row.status, lastError: row.lastError });
      } else if (error instanceof OrngBotApiError && error.code === 'account_suspended') {
        // OC2.12: our team stopped the OrngBot account. The popup is already off (OrngBot refuses it); the tab says
        // why instead of "connected". Not stored: it clears by itself once the account is back.
        suspended = true;
      } else {
        this.logger.warn(`orngbot.list_failed projectId=${project.id} ${String(error)}`);
        unreachable = true;
      }
    }
    const bot = !picking && listed ? (listed.find((b) => b.id === row.botId) ?? null) : null;
    if (!picking && listed && !bot && row.status !== 'bot_gone') {
      // Deleted, moved to another account, or no longer in the key's reach: the popup comes off.
      await this.markBotGone(project);
      row.status = 'bot_gone';
    }
    const status = suspended
      ? 'suspended'
      : unreachable && row.status === 'ok'
        ? 'error'
        : row.status;
    return {
      available: this.available(),
      connected: true,
      botId: picking ? null : row.botId,
      botName: picking ? null : (bot?.name ?? row.botName),
      showPopup: optionsOf(row).showPopup,
      botStatus: bot && bot.status !== 'on' ? bot.status : null,
      status,
      lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
      lastError: unreachable ? UNREACHABLE : row.lastError,
      openUrl: picking ? `${this.appUrl()}/bots` : `${this.appUrl()}/bots/${row.botId}`,
      scopes: scopesOf(row),
      bots: await this.choices(project, listed ?? [], viewer.owner),
      canMakeBots: this.canMakeBots(row),
      needsPlan: bot?.needsPlan ?? false,
      plansUrl,
      learning: !picking && (await this.learning(row)),
    };
  }

  /**
   * Whether the site's pages are on their way to the bot: a sync queued (a publish, a pick, a switch) or running. The
   * tab says so instead of "nothing in its memory" in the seconds before they arrive.
   */
  private async learning(row: ProjectIntegrationEntity): Promise<boolean> {
    if (!row.botId || !optionsOf(row).syncMemory || !scopesOf(row).includes('memory')) return false;
    try {
      return Boolean(await this.queue.getJob(`${ORNGBOT_JOBS.syncMemory}-${row.projectId}`));
    } catch {
      return false; // Redis away: the tab shows the bot's own status.
    }
  }

  /** OC2.13: the bots to pick from, each with the owner's other projects that already use it. */
  private async choices(project: Owned, bots: PublicBot[], owner: boolean): Promise<ChatbotBot[]> {
    if (bots.length === 0) return [];
    if (!owner) return bots.map((b) => ({ ...choice(b), alsoOn: [] }));
    // Only this OrngPages account's own projects: a bot id says nothing about anyone else's.
    const rows = await this.integrations.manager.query<{ botId: string; name: string }[]>(
      `SELECT i."botId", p.name FROM project_integrations i JOIN projects p ON p.id = i."projectId"
        WHERE i.kind = 'orngbot' AND i.ciphertext IS NOT NULL AND i."botId" = ANY($1::text[])
          AND p."userId" = $2 AND p.id <> $3 AND p."deletedAt" IS NULL
        ORDER BY p.name`,
      [bots.map((b) => b.id), project.userId, project.id],
    );
    return bots.map((b) => ({
      ...choice(b),
      alsoOn: rows.filter((r) => r.botId === b.id).map((r) => r.name),
    }));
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
    let made = false;
    if (!bot && reachable.length === 0 && allBots && scopes.includes('bots')) {
      const businessName = (project.siteSettings?.businessName || project.name).trim().slice(0, 80);
      bot = await this.call(project, () => client.createBot({ businessName }));
      made = true;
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
          leadsSyncedAt: leadsFrom(bot, existing, made),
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

  /**
   * OC2.3, OC2.13: the bot the owner picked of those the key reaches, first or in place of the one before; null makes a
   * new one for the business. A switch takes this site's pages out of the bot before (they'd answer for the wrong
   * business) and copies only the new bot's leads from now on (it may answer on another site too).
   */
  async pick(project: ProjectEntity, botId: string | null): Promise<ProjectChatbot> {
    const row = await this.requireConnected(project);
    if (botId !== null && botId === row.botId && row.status === 'ok') return this.state(project);
    if (row.status === 'key_invalid') {
      throw new BadRequestException({ code: 'AI_KEY_INVALID', message: KEY_INVALID });
    }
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
    const before = row.botId;
    Object.assign(row, {
      botId: bot.id,
      botPublicId: bot.publicId,
      botName: bot.name,
      status: 'ok' as const,
      lastError: null,
      leadsSyncedAt: leadsFrom(bot, row, botId === null),
    });
    await this.integrations.save(row);
    if (before && before !== bot.id) void this.forgetPages(row, before);
    await this.chose(project, row);
    return this.state(project);
  }

  /** OC2.13: this project's pages out of a bot it no longer uses. Best effort: a bot gone or out of reach keeps them. */
  private async forgetPages(row: ProjectIntegrationEntity, botId: string): Promise<void> {
    if (!scopesOf(row).includes('memory')) return;
    try {
      const client = this.clientFor(row);
      const ours = externalPrefix(row.projectId);
      const stale = (await client.sources(botId)).filter((source) =>
        source.externalId?.startsWith(ours),
      );
      for (const source of stale) {
        // eslint-disable-next-line no-await-in-loop -- one at a time, like the sync
        await client.removeExternal(botId, source.externalId!);
      }
      this.logger.log(
        `orngbot.pages_forgotten projectId=${row.projectId} bot=${botId} count=${stale.length}`,
      );
    } catch (error) {
      this.logger.warn(`orngbot.forget_failed projectId=${row.projectId} ${String(error)}`);
    }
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
      throw new NotFoundException({
        code: 'AI_OFF',
        message: `Connect ${ASSISTANT_PRODUCT_NAME} first.`,
      });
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
        lastError: `This bot moved to another account or was deleted. Connect ${ASSISTANT_PRODUCT_NAME} again.`,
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
        if (missing.length > 0 && allowed.length + missing.length <= ORNGBOT_ALLOWED_DOMAINS) {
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
        assistantWidgetHost(this.config.get('assistant'), this.config.get('core').ROOT_DOMAIN),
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
