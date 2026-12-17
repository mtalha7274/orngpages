import { CodeStoreService } from '../../code/code-store.service';
import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import { ContactsService } from '../../contacts/contacts.service';
import { DeploymentEntity, ProjectEntity, ProjectIntegrationEntity } from '../../database/entities';
import { siteOrigin } from '../../projects/live-url';
import { readManifest } from '../../publishing/render-deployment';
import { StorageService } from '../../storage/storage.service';
import { businessText, slimHtml, titleOf } from './business-text';
import { AI_CHAT_FORM_KEY, externalPrefix, pageExternalId } from './jobs';
import { OrngBotIntegrationService, optionsOf, scopesOf } from './orngbot-integration.service';
import { OrngBotApiError } from './orngbot.client';

/** Pages sent per sync, like a website crawl (ORNGBOT-PLAN OB0.5). */
const MAX_PAGES = 100;
const PAGE_BYTES = 2_000_000;
const MAX_CONTENT = 500_000;

async function readAll(stream: NodeJS.ReadableStream, maxBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > maxBytes) break;
    chunks.push(buffer);
  }
  return Buffer.concat(chunks);
}

/**
 * ORNGBOT-APP-PLAN BA7.4, BA15.8: after a publish, the project's published pages (read from storage, never fetched) and
 * its business details go to the connected bot through `PUT /bots/{botId}/sources/external/{id}`, one source per
 * page; pages that are gone are deleted. A key OrngBot no longer accepts, or a bot it no longer reaches (deleted or
 * moved), stops the sync and shows on the project's OrngBot card.
 */
@Injectable()
export class OrngBotSyncService {
  private readonly logger = new Logger(OrngBotSyncService.name);

  constructor(
    private readonly integration: OrngBotIntegrationService,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
    @InjectRepository(ProjectIntegrationEntity)
    private readonly integrations: Repository<ProjectIntegrationEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(DeploymentEntity)
    private readonly deployments: Repository<DeploymentEntity>,
    private readonly contacts: ContactsService,
    private readonly code: CodeStoreService,
  ) {}

  /**
   * ORNGBOT-PARTNER-PLAN PK3.1: the bot's new leads into the project's Leads, read through the API, oldest first so
   * `leadsSyncedAt` only moves past what was copied. OrngBot already emailed the owner, so nothing is sent here.
   * ORNGBOT-CONNECT-PLAN OC0.4: for a bot connected through "Connect with OrngBot" whose key may read conversations; one
   * connected with a key pasted before keeps its leads in OrngBot (PK3.2).
   */
  async syncLeads(projectId: string): Promise<number> {
    const row = await this.integrations.findOne({ where: { projectId, kind: 'orngbot' } });
    if (
      !row?.botId ||
      !row.ciphertext ||
      !row.options.scopes?.includes('conversations') ||
      row.status === 'bot_gone' ||
      row.status === 'key_invalid' ||
      row.status === 'pick_bot'
    ) {
      return 0;
    }
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!project || project.deletedAt) return 0;
    const leads = await this.integration
      .clientFor(row)
      .leads(row.botId, row.leadsSyncedAt?.toISOString())
      .catch(async (error: unknown) => {
        // A revoked key: marked, so the sweep stops trying it and the Chatbot tab asks to connect again.
        if (error instanceof OrngBotApiError && error.status === 401) {
          await this.integrations.update(row.id, {
            status: 'key_invalid',
            lastError: `${ASSISTANT_PRODUCT_NAME} no longer accepts this connection. Connect it again.`,
          });
          return [];
        }
        throw error;
      });
    const fresh = leads.toSorted((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const lead of fresh) {
      // eslint-disable-next-line no-await-in-loop -- one at a time: a returning visitor joins their own lead
      await this.contacts.ingest(project, {
        formKey: AI_CHAT_FORM_KEY,
        name: lead.name,
        email: lead.email,
        // ORNGBOT-FEATURES-PLAN BF8: the phone and custom fields the chat asked for (absent from an older OrngBot).
        phone: lead.phone ?? null,
        message: lead.message || null,
        ...(lead.fields?.length
          ? { fields: lead.fields.map((f) => ({ name: f.key, label: f.label, value: f.value })) }
          : {}),
      });
      // eslint-disable-next-line no-await-in-loop
      await this.integrations.update(row.id, { leadsSyncedAt: new Date(lead.createdAt) });
    }
    if (fresh.length > 0) {
      this.logger.log(`orngbot.leads_copied projectId=${projectId} count=${fresh.length}`);
    }
    return fresh.length;
  }

  /** PK3.1: every project with AI on, one after another. A failure is logged and the next sweep tries again. */
  async sweepLeads(): Promise<void> {
    const rows = await this.integrations.manager.query<{ projectId: string }[]>(
      `SELECT i."projectId" FROM project_integrations i JOIN projects p ON p.id = i."projectId"
        WHERE i.kind = 'orngbot' AND i.ciphertext IS NOT NULL AND i."botId" IS NOT NULL
          AND i.options->'scopes' ? 'conversations' AND i.status = 'ok'
          AND p."deletedAt" IS NULL`,
    );
    for (const { projectId } of rows) {
      // eslint-disable-next-line no-await-in-loop -- a handful of API calls each; no burst at OrngBot
      await this.syncLeads(projectId).catch((error: unknown) =>
        this.logger.warn(`orngbot.leads_failed projectId=${projectId} ${String(error)}`),
      );
    }
  }

  /** The live site's pages, read from its deployment one at a time. */
  private async publishedPages(
    projectId: string,
    deployment: DeploymentEntity,
  ): Promise<SyncPage[]> {
    const prefix = deployment.contentPrefix ?? deployment.storagePrefix!;
    const manifest = await readManifest(this.storage, projectId, deployment.id, prefix);
    return manifest.files
      .filter(
        (file) => file.contentType.startsWith('text/html') && /(^|\/)index\.html$/.test(file.path),
      )
      .slice(0, MAX_PAGES)
      .map((file) => ({
        path: file.path === 'index.html' ? '/' : `/${file.path.replace(/\/index\.html$/, '')}`,
        title: null,
        html: async () => {
          const stream = await this.storage.getObjectStream('sites', `${prefix}${file.path}`);
          return (await readAll(stream, PAGE_BYTES)).toString('utf8');
        },
      }));
  }

  /** A site not published yet: its draft's pages as built now, so its bot can answer in the preview. */
  private async draftPages(projectId: string): Promise<SyncPage[]> {
    const build = await this.code.buildCurrent(projectId, 'static');
    if (!build.ok) return [];
    const titles = new Map((build.manifest?.pages ?? []).map((page) => [page.path, page.title]));
    return Object.entries(build.pages)
      .slice(0, MAX_PAGES)
      .map(([path, html]) => ({
        path,
        title: titles.get(path) ?? null,
        html: () => Promise.resolve(html),
      }));
  }

  async sync(projectId: string): Promise<void> {
    const row = await this.integrations.findOne({ where: { projectId, kind: 'orngbot' } });
    if (!row?.ciphertext || !optionsOf(row).syncMemory || row.status === 'key_invalid') return;
    if (row.status === 'bot_gone' || row.status === 'pick_bot') return;
    // OC0.4: the pages go to the bot's memory only when the owner let the key change it.
    if (!scopesOf(row).includes('memory')) return;
    const project = await this.projects.findOne({ where: { id: projectId } });
    const deployment =
      project?.status === 'PUBLISHED' && project.activeDeploymentId
        ? await this.deployments.findOne({ where: { id: project.activeDeploymentId } })
        : null;
    if (!project) return;
    // Connected before keys belonged to accounts (BA15.4): the owner picks the bot again.
    if (!row.botId) {
      await this.integration.markBotGone(project);
      return;
    }
    const botId = row.botId;

    const client = this.integration.clientFor(row);
    try {
      const core = this.config.get('core');
      const siteUrl = siteOrigin(
        project.customDomain ?? `${project.slug}.${core.ROOT_DOMAIN}`,
        core,
      );
      const pages = deployment?.storagePrefix
        ? await this.publishedPages(project.id, deployment)
        : await this.draftPages(project.id);
      const sent = new Set<string>();

      const business = project.siteSettings ? businessText(project.siteSettings, siteUrl) : null;
      if (business) {
        const id = pageExternalId(project.id, 'business');
        await client.putExternal(botId, id, {
          title: project.siteSettings?.businessName || project.name,
          format: 'text',
          content: business,
        });
        sent.add(id);
      }
      for (const page of pages) {
        const path = page.path;
        // One page in memory at a time.
        // eslint-disable-next-line no-await-in-loop
        const html = await page.html();
        const content = slimHtml(html).slice(0, MAX_CONTENT);
        const id = pageExternalId(project.id, path);
        try {
          // eslint-disable-next-line no-await-in-loop
          await client.putExternal(botId, id, {
            title: page.title ?? titleOf(html, path === '/' ? project.name : path),
            format: 'html',
            content,
            url: `${siteUrl}${path === '/' ? '/' : path}`,
          });
          sent.add(id);
        } catch (error) {
          // A page with no text (a redirect, an empty page) is skipped; anything else stops the sync.
          if (!(error instanceof OrngBotApiError && error.status === 400)) throw error;
        }
      }

      const ours = externalPrefix(project.id);
      const stale = (await client.sources(botId)).filter(
        (source) => source.externalId?.startsWith(ours) && !sent.has(source.externalId),
      );
      for (const source of stale) {
        // eslint-disable-next-line no-await-in-loop
        await client.removeExternal(botId, source.externalId!);
      }
      await this.integrations.update(row.id, {
        status: 'ok',
        lastError: null,
        lastSyncAt: new Date(),
      });
      await this.syncLeads(projectId).catch((error: unknown) =>
        this.logger.warn(`orngbot.leads_failed projectId=${projectId} ${String(error)}`),
      );
      this.logger.log(
        `orngbot.synced projectId=${project.id} pages=${sent.size} removed=${stale.length}`,
      );
    } catch (error) {
      if (error instanceof OrngBotApiError && error.code === 'bot_not_found') {
        await this.integration.markBotGone(project);
        return;
      }
      if (error instanceof OrngBotApiError && error.status === 401) {
        await this.integrations.update(row.id, {
          status: 'key_invalid',
          lastError: `${ASSISTANT_PRODUCT_NAME} no longer accepts this connection. Connect it again.`,
        });
        return;
      }
      await this.integrations.update(row.id, {
        status: 'error',
        lastError:
          error instanceof OrngBotApiError
            ? error.message
            : `Your pages couldn't be sent to ${ASSISTANT_PRODUCT_NAME}. We'll try again.`,
      });
      throw error;
    }
  }
}

/** One page for the bot's memory: its path, its title when known, and its HTML on demand. */
interface SyncPage {
  path: string;
  title: string | null;
  html: () => Promise<string>;
}
