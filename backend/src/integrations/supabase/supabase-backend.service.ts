import { randomBytes } from 'node:crypto';
import { Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { APP_SCHEMA_PATH } from '@repo/shared/app';
import {
  BACKEND_ERROR,
  type BackendConnectResult,
  type BackendOptions,
  type BackendReturnTo,
  type BackendStatus,
  type ChooseBackend,
  type ConnectedBackend,
  type FinishBackendConnect,
  type ProjectBackendState,
  type RegionGroup,
  REPLACEABLE_BACKEND_STATUSES,
  type SupabaseAccount,
  supabaseDashboardUrl,
} from '@repo/shared/backend';
import type Redis from 'ioredis';
import { type EntityManager, In, Not, type Repository } from 'typeorm';
import { AppDbService } from '../../apps/app-db.service';
import { AppConfigService } from '../../config/app-config.service';
import {
  ProjectBackendEntity,
  ProjectEntity,
  type SupabaseConnectionEntity,
} from '../../database/entities';
import { AccountFeaturesService } from '../../features/account-features.service';
import { REDIS_CLIENT } from '../../redis/redis.module';
import {
  describeSupabaseError,
  type SupabaseApi,
  SupabaseApiError,
  type SupabaseProject,
} from './supabase-api';
import { backendError, SupabaseAppService, toBackendError } from './supabase-app.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { SupabaseChangesService } from './supabase-changes.service';
import { SupabaseEmailsService } from './supabase-emails.service';
import { SupabaseSecretsService } from './supabase-secrets.service';
import { SupabaseSiteFilesService } from './supabase-site-files.service';

/** How often a page visit asks Supabase again. */
const CHECK_EVERY_MS = 60_000;
const CHECK_STARTING_EVERY_MS = 2_500;
/** A page never waits longer than this for Supabase. */
const PAGE_WAIT_MS = 6_000;
/** Its services report healthy a little after the project does; past this we stop waiting for them. */
const SERVICES_GRACE_MS = 5 * 60_000;
const CHOOSE_LOCK_SECONDS = 120;
/** Our publishable key, when the project has none. */
const KEY_NAME = 'default';
/** An AI's call waits this long for a new Supabase project before it hears "not yet" (EB6.12). */
const AI_WAIT_MS = 25_000;
/** Supabase is up within a minute or two; a slow day is a few. */
const CHAT_WAIT_MS = 4 * 60_000;
const AI_LOOKS_EVERY_MS = 2_500;

const PAUSED = new Set(['INACTIVE', 'PAUSING', 'PAUSE_FAILED']);
const GONE = new Set(['REMOVED', 'GOING_DOWN']);
const FAILED = new Set(['INIT_FAILED', 'RESTORE_FAILED']);
const UP = new Set(['ACTIVE_HEALTHY', 'ACTIVE_UNHEALTHY']);

/** Supabase's own status words as ours; a word we don't know is a project on its way somewhere. */
export function backendStatusOf(status: string): BackendStatus {
  if (UP.has(status)) return 'ready';
  if (PAUSED.has(status)) return 'paused';
  if (GONE.has(status)) return 'gone';
  if (FAILED.has(status)) return 'failed';
  return 'starting';
}

const REGION_NAMES: Record<string, string> = {
  'us-east-1': 'North Virginia, US',
  'us-east-2': 'Ohio, US',
  'us-west-1': 'North California, US',
  'us-west-2': 'Oregon, US',
  'ca-central-1': 'Central Canada',
  'sa-east-1': 'São Paulo, Brazil',
  'eu-west-1': 'Ireland',
  'eu-west-2': 'London, UK',
  'eu-west-3': 'Paris, France',
  'eu-central-1': 'Frankfurt, Germany',
  'eu-central-2': 'Zurich, Switzerland',
  'eu-north-1': 'Stockholm, Sweden',
  'ap-south-1': 'Mumbai, India',
  'ap-southeast-1': 'Singapore',
  'ap-southeast-2': 'Sydney, Australia',
  'ap-northeast-1': 'Tokyo, Japan',
  'ap-northeast-2': 'Seoul, South Korea',
  'ap-east-1': 'Hong Kong',
  'group:americas': 'Americas',
  'group:emea': 'Europe, Middle East and Africa',
  'group:apac': 'Asia-Pacific',
};
const regionLabel = (code: string) => REGION_NAMES[code] ?? code;

const toConnectionDto = (row: SupabaseConnectionEntity) => ({
  id: row.id,
  organizationName: row.organizationName,
  organizationSlug: row.organizationSlug,
  status: row.status,
});

const notConnected = () =>
  backendError(409, BACKEND_ERROR.NOT_CONNECTED, 'This project isn’t connected to Supabase.');

/**
 * EXTERNAL-BACKEND-PLAN EB2: a project's Supabase backend: approving, choosing or making the Supabase project, how it
 * is doing, and letting go of it. We never delete a Supabase project and never touch its data here.
 */
@Injectable()
export class SupabaseBackendService {
  private readonly logger = new Logger('supabase');
  /** Shorter in tests. */
  aiWaitMs = AI_WAIT_MS;
  /** EB9.1: our own chat waits in the call itself, so waiting costs no model calls. Shorter in tests. */
  chatWaitMs = CHAT_WAIT_MS;

  constructor(
    private readonly app: SupabaseAppService,
    private readonly connections: SupabaseConnectionsService,
    private readonly features: AccountFeaturesService,
    private readonly appDb: AppDbService,
    private readonly config: AppConfigService,
    private readonly siteFiles: SupabaseSiteFilesService,
    private readonly changes: SupabaseChangesService,
    private readonly secrets: SupabaseSecretsService,
    private readonly emails: SupabaseEmailsService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  /** This server and the project's owner have the feature. */
  async availableFor(project: Pick<ProjectEntity, 'userId'>): Promise<boolean> {
    return this.app.available && (await this.features.has(project.userId, 'supabase'));
  }

  find(projectId: string): Promise<ProjectBackendEntity | null> {
    return this.backends.findOne({ where: { projectId } });
  }

  // --- The Supabase page ---------------------------------------------------------------------------------------------

  async state(
    project: ProjectEntity,
    viewer: { userId: string },
    options: { fresh?: boolean } = {},
  ): Promise<ProjectBackendState> {
    const canManage = viewer.userId === project.userId;
    const available = await this.availableFor(project);
    let backend = await this.find(project.id);
    if (backend && this.app.available) backend = await this.checkForPage(backend, options.fresh);
    const connections = available && canManage ? await this.connections.list(project.userId) : [];
    return {
      available,
      canManage,
      blocked: backend || !available ? null : await this.blockedReason(project),
      connections: connections.map(toConnectionDto),
      backend: backend ? await this.toDto(project, backend, connections, canManage) : null,
    };
  }

  private async toDto(
    project: ProjectEntity,
    backend: ProjectBackendEntity,
    connections: SupabaseConnectionEntity[],
    canManage: boolean,
  ): Promise<ConnectedBackend> {
    const sharing = canManage ? await this.othersOn(project, backend.ref) : [];
    return {
      kind: 'supabase',
      ref: backend.ref,
      name: backend.name,
      region: backend.region,
      regionLabel: backend.region ? regionLabel(backend.region) : null,
      organizationName:
        connections.find((row) => row.id === backend.connectionId)?.organizationName ?? null,
      status: backend.status,
      freePlan: backend.freePlan,
      dashboardUrl: supabaseDashboardUrl(backend.ref),
      sharedWith: sharing.map(({ id, name }) => ({ id, name })),
      lastCheckedAt: backend.lastCheckedAt?.toISOString() ?? null,
      problem: backend.lastError,
      connectedAt: backend.createdAt.toISOString(),
    };
  }

  /** The owner's other projects on the same Supabase project. */
  async othersOn(
    project: Pick<ProjectEntity, 'id' | 'userId'>,
    ref: string,
  ): Promise<ProjectEntity[]> {
    const rows = await this.backends.find({
      where: { ref, projectId: Not(project.id) },
      select: { id: true, projectId: true },
    });
    if (rows.length === 0) return [];
    return this.projects.find({
      where: { id: In(rows.map((row) => row.projectId)), userId: project.userId },
      select: { id: true, name: true },
      order: { createdAt: 'ASC' },
    });
  }

  /**
   * EB0.9: a project whose visitors already have accounts or records with us keeps them; moving them is a later step.
   * Content the owner edits (a menu, services) stays with us either way, so it never blocks.
   */
  async blockedReason(project: ProjectEntity): Promise<string | null> {
    if (project.capabilities.includes('store')) {
      return 'This project has a store, which keeps its own data.';
    }
    const linked =
      project.dataHomeId !== null ||
      (await this.projects.exists({ where: { dataHomeId: project.id } }));
    if (linked) {
      return 'This project shares its data with another one. Stop sharing first, then connect Supabase.';
    }
    const [found] = await this.appDb.withAppScope(project.id, 'live', (scope) =>
      scope.manager.query<{ users: boolean; records: boolean }[]>(
        `SELECT
           EXISTS (SELECT 1 FROM app_runtime_state
                    WHERE "projectId" = $1 AND env = $2 AND kind = 'user'
                      AND ("expiresAt" IS NULL OR "expiresAt" > now())) AS users,
           EXISTS (SELECT 1 FROM app_records
                    WHERE "projectId" = $1 AND env = $2 AND "createdBy" IS NOT NULL
                      AND NOT sample AND "deletedAt" IS NULL) AS records`,
        [scope.projectId, scope.env],
      ),
    );
    if (found?.users) {
      return 'Visitors already have accounts on this project. Moving them to Supabase isn’t possible yet, so use a new project.';
    }
    if (found?.records) {
      return 'Visitors already saved data in this project. Moving it to Supabase isn’t possible yet, so use a new project.';
    }
    return null;
  }

  // --- Approving on Supabase -----------------------------------------------------------------------------------------

  /** EB6.8: the account's own approvals, with no project in it yet (the steps after sign-up). */
  async account(userId: string): Promise<SupabaseAccount> {
    const available = await this.availableFor({ userId });
    return {
      available,
      connections: available ? (await this.connections.list(userId)).map(toConnectionDto) : [],
    };
  }

  /** EB6.8: approve before there is a project; each project picks its own Supabase project later. */
  async startAccountConnect(userId: string): Promise<{ url: string }> {
    await this.requireAvailable({ userId });
    return {
      url: await this.connections.start({ userId, projectId: null, returnTo: 'onboarding' }),
    };
  }

  async startConnect(
    project: ProjectEntity,
    userId: string,
    returnTo: BackendReturnTo,
  ): Promise<{ url: string }> {
    await this.requireAvailable(project);
    const backend = await this.find(project.id);
    if (!backend) await this.requireNotBlocked(project);
    const connection = backend?.connectionId
      ? await this.connections.find(backend.connectionId, userId)
      : null;
    return {
      url: await this.connections.start({
        userId,
        projectId: project.id,
        returnTo,
        organizationSlug: connection?.organizationSlug,
      }),
    };
  }

  async finishConnect(userId: string, input: FinishBackendConnect): Promise<BackendConnectResult> {
    const pending = await this.connections.take(input.state);
    // Someone else's state reads like an old one: the page it was opened on tells nothing about its owner.
    if (!pending || pending.userId !== userId) {
      throw backendError(
        400,
        BACKEND_ERROR.STATE_EXPIRED,
        'This link was used already or is too old. Start again.',
      );
    }
    const { projectId, returnTo } = pending;
    const project =
      projectId === null ? null : await this.projects.findOne({ where: { id: projectId, userId } });
    if (projectId !== null && !project) throw new NotFoundException();
    await this.requireAvailable({ userId });
    if (input.error || !input.code) return { projectId, returnTo, outcome: 'cancelled' };
    try {
      const connection = await this.connections.finish(pending, input.code);
      if (project) await this.reattach(project, connection);
    } catch (error) {
      this.logger.warn(`supabase.connect_failed ${describeSupabaseError(error)}`);
      if (error instanceof SupabaseApiError && error.kind === 'scopes') {
        // Ours to fix, for every owner: the permission names, nobody's data.
        this.logger.error(`supabase.app_permissions_missing ${error.message}`);
      }
      throw toBackendError(error);
    }
    this.logger.log(
      `supabase.connected ${projectId === null ? 'onboarding' : `projectId=${projectId}`}`,
    );
    return { projectId, returnTo, outcome: 'connected' };
  }

  /** A project that came with a backend (moved from another account, or its approval was let go of) uses this one. */
  private async reattach(
    project: ProjectEntity,
    connection: SupabaseConnectionEntity,
  ): Promise<void> {
    const backend = await this.find(project.id);
    if (!backend || backend.connectionId === connection.id) return;
    try {
      await this.connections.use(connection.id, (api) => api.project(backend.ref));
    } catch (error) {
      const kind = error instanceof SupabaseApiError ? error.kind : null;
      if (kind !== 'gone' && kind !== 'denied') throw error;
      if (backend.status === 'gone') return;
      throw backendError(
        409,
        BACKEND_ERROR.SUPABASE_REFUSED,
        `“${connection.organizationName}” can’t open “${backend.name}”, the Supabase project this app uses. Approve the organization it’s in, or disconnect it first.`,
      );
    }
    await this.backends.update(backend.id, {
      connectionId: connection.id,
      status: 'unreachable',
      lastCheckedAt: null,
      lastError: null,
    });
  }

  // --- Choosing the project ------------------------------------------------------------------------------------------

  async options(project: ProjectEntity, connectionId: string): Promise<BackendOptions> {
    await this.requireAvailable(project);
    const connection = await this.requireConnection(project, connectionId);
    try {
      return await this.connections.use(connection.id, async (api) => {
        const [plan, regions, projects] = await Promise.all([
          api.plan(connection.organizationSlug).catch(ignoreUnlessRevoked),
          api.regions(connection.organizationSlug),
          api.projects(),
        ]);
        const usable = projects.filter(
          (row) =>
            belongsTo(row, connection) && !['gone', 'failed'].includes(backendStatusOf(row.status)),
        );
        const used = await this.usedBy(
          project,
          usable.map((row) => row.ref),
        );
        const recommendedGroup = regions.recommendations?.smartGroup?.code;
        const recommended = new Set(
          (regions.recommendations?.specific ?? []).map((region) => region.code),
        );
        return {
          connectionId: connection.id,
          organizationName: connection.organizationName,
          freePlan: plan === null ? null : plan === 'free',
          regions: [
            ...regions.all.smartGroup.map((region) => ({
              id: `group:${region.code}`,
              label: regionLabel(`group:${region.code}`),
              recommended: region.code === recommendedGroup,
            })),
            ...regions.all.specific
              .filter((region) => !region.status)
              .map((region) => ({
                id: region.code,
                label: regionLabel(region.code),
                recommended: recommended.has(region.code),
              })),
          ],
          projects: usable.map((row) => ({
            ref: row.ref,
            name: row.name,
            regionLabel: regionLabel(row.region),
            paused: backendStatusOf(row.status) === 'paused',
            usedBy: used.get(row.ref) ?? [],
          })),
        };
      });
    } catch (error) {
      throw toBackendError(error);
    }
  }

  private async usedBy(project: ProjectEntity, refs: string[]): Promise<Map<string, string[]>> {
    const names = new Map<string, string[]>();
    if (refs.length === 0) return names;
    const rows = await this.backends.find({
      where: { ref: In(refs), projectId: Not(project.id), project: { userId: project.userId } },
      relations: { project: true },
    });
    for (const row of rows) {
      names.set(row.ref, [...(names.get(row.ref) ?? []), row.project.name]);
    }
    return names;
  }

  /** Makes a new Supabase project, or takes one that's there. One at a time per project, so a double click makes one. */
  async choose(project: ProjectEntity, input: ChooseBackend): Promise<ProjectBackendEntity> {
    await this.requireAvailable(project);
    const connection = await this.requireConnection(project, input.connectionId);
    const lock = `supabase:choose:${project.id}`;
    if ((await this.redis.set(lock, '1', 'EX', CHOOSE_LOCK_SECONDS, 'NX')) !== 'OK') {
      throw backendError(409, BACKEND_ERROR.ALREADY, 'Supabase is already setting this up.');
    }
    try {
      const existing = await this.find(project.id);
      if (existing && !REPLACEABLE_BACKEND_STATUSES.includes(existing.status)) {
        throw backendError(
          409,
          BACKEND_ERROR.ALREADY,
          'This project already uses a Supabase project. Disconnect it first.',
        );
      }
      if (!existing) await this.requireNotBlocked(project);
      const chosen = await this.connections.use(connection.id, (api) =>
        input.mode === 'new'
          ? this.create(api, connection, input)
          : this.takeExisting(api, connection, input.ref),
      );
      if (existing) {
        await this.backends.delete({ id: existing.id });
        await this.changes.expireOpen(project.id);
      }
      const saved = await this.backends.save(
        this.backends.create({
          projectId: project.id,
          connectionId: connection.id,
          ref: chosen.ref,
          name: chosen.name,
          region: chosen.region,
          status: 'starting',
          startingSince: new Date(),
          publishableKey: null,
          freePlan: null,
          lastCheckedAt: null,
          lastError: null,
          addresses: [],
        }),
      );
      this.logger.log(`supabase.chosen projectId=${project.id} mode=${input.mode}`);
      return saved;
    } catch (error) {
      if (error instanceof SupabaseApiError && error.kind === 'uncertain') {
        // Created or not, we can't tell: it shows up under "Use an existing one" if it was.
        throw backendError(
          503,
          BACKEND_ERROR.SUPABASE_BUSY,
          'Supabase didn’t answer in time. If the project was made, you’ll find it under “Use an existing one” in a minute.',
        );
      }
      throw toBackendError(error);
    } finally {
      await this.redis.del(lock);
    }
  }

  /** The approval a new Supabase project is made with when nobody picks one: the newest that works. */
  async approval(userId: string): Promise<SupabaseConnectionEntity | null> {
    return (await this.connections.list(userId)).findLast((row) => row.status === 'ok') ?? null;
  }

  /**
   * EB6.12: the owner's AI makes the Supabase project itself, in the account the owner approved. `cost`: nothing was
   * made, because Supabase would bill the owner for it and nobody asked them yet.
   */
  async make(
    project: ProjectEntity,
    connection: SupabaseConnectionEntity,
    input: { near: RegionGroup; agreedToCost: boolean },
  ): Promise<'made' | 'cost'> {
    const options = await this.options(project, connection.id);
    if (options.freePlan !== true && !input.agreedToCost) return 'cost';
    const region =
      options.regions.find((row) => row.id === `group:${input.near}`) ??
      options.regions.find((row) => row.recommended) ??
      options.regions[0];
    if (!region) throw toBackendError(new SupabaseApiError('refused', 'no region has room.'));
    await this.choose(project, {
      mode: 'new',
      connectionId: connection.id,
      name: project.name.trim().slice(0, 60) || 'App',
      region: region.id,
    });
    return 'made';
  }

  /** Follows a project that's starting, for as long as an AI's call may take. Our own chat waits longer (EB9.1). */
  async waitWhileStarting(
    projectId: string,
    { ms = this.aiWaitMs, signal }: { ms?: number; signal?: AbortSignal } = {},
  ): Promise<void> {
    const until = Date.now() + ms;
    /* eslint-disable no-await-in-loop -- looks again every few seconds */
    for (;;) {
      const backend = await this.find(projectId);
      if (backend?.status !== 'starting') return;
      if ((await this.check(backend)).status !== 'starting') return;
      if (signal?.aborted || Date.now() + AI_LOOKS_EVERY_MS > until) return;
      await new Promise((resolve) => {
        setTimeout(resolve, AI_LOOKS_EVERY_MS);
      });
    }
    /* eslint-enable no-await-in-loop */
  }

  private create(
    api: SupabaseApi,
    connection: SupabaseConnectionEntity,
    input: Extract<ChooseBackend, { mode: 'new' }>,
  ): Promise<SupabaseProject> {
    const group = input.region.startsWith('group:');
    return api.createProject({
      organizationSlug: connection.organizationSlug,
      name: input.name,
      region: {
        type: group ? 'smartGroup' : 'specific',
        code: group ? input.region.slice('group:'.length) : input.region,
      },
      // Never stored and never shown: the owner sets their own on Supabase if they need one.
      databasePassword: randomBytes(30).toString('base64url'),
      siteUrl: this.config.get('core').APP_URL,
    });
  }

  private async takeExisting(
    api: SupabaseApi,
    connection: SupabaseConnectionEntity,
    ref: string,
  ): Promise<SupabaseProject> {
    const found = await api.project(ref);
    if (!belongsTo(found, connection)) {
      throw new SupabaseApiError('gone', 'Not in this organization.');
    }
    return found;
  }

  // --- How it's doing ------------------------------------------------------------------------------------------------

  /** The page's look: at most once a minute (seconds while it starts), and never long. */
  private async checkForPage(
    backend: ProjectBackendEntity,
    fresh = false,
  ): Promise<ProjectBackendEntity> {
    const every = backend.status === 'starting' ? CHECK_STARTING_EVERY_MS : CHECK_EVERY_MS;
    const due = Date.now() - (backend.lastCheckedAt?.getTime() ?? 0) >= every;
    if (!due && !fresh) return backend;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<ProjectBackendEntity>((resolve) => {
      timer = setTimeout(() => resolve(backend), PAGE_WAIT_MS);
    });
    try {
      return await Promise.race([this.check(backend), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Asks Supabase how the project is doing and stores the answer. Never throws. */
  async check(backend: ProjectBackendEntity): Promise<ProjectBackendEntity> {
    const patch: Partial<ProjectBackendEntity> = { lastCheckedAt: new Date() };
    const before = backend.status;
    try {
      if (!backend.connectionId) throw new SupabaseApiError('revoked', 'No approval.');
      Object.assign(
        patch,
        await this.connections.use(backend.connectionId, (api) => this.look(api, backend)),
      );
    } catch (error) {
      const kind = error instanceof SupabaseApiError ? error.kind : null;
      if (kind === null) this.logger.error(`supabase.check_failed ${String(error)}`);
      if (kind === 'revoked' || kind === 'denied' || kind === 'scopes') {
        patch.status = 'revoked';
        patch.lastError = null;
      } else if (kind === 'gone') {
        patch.status = 'gone';
        patch.lastError = null;
      } else if (kind !== 'limit' && backend.status !== 'starting') {
        patch.status = 'unreachable';
      }
    }
    // Only if it's still the same Supabase project: a disconnect meanwhile wins.
    const saved = await this.backends.update({ id: backend.id, ref: backend.ref }, patch);
    Object.assign(backend, patch);
    if (saved.affected && backend.status === 'ready') {
      await this.followOnSite(backend);
      if (before !== 'ready') await this.openSecretsPage(backend.projectId);
      if (before !== 'ready') await this.dropEmptyDatabase(backend.projectId);
      if (before !== 'ready') await this.sendSecrets(backend);
    }
    return backend;
  }

  /** Functions' keys are saved on the Secrets page, so the project has one. */
  private async openSecretsPage(projectId: string): Promise<void> {
    await this.projects.query(
      `UPDATE projects SET capabilities = array_append(capabilities, 'secrets')
        WHERE id = $1 AND NOT 'secrets' = ANY(capabilities)`,
      [projectId],
    );
  }

  /**
   * Our own Database, turned on but never given a table, goes once Supabase is the project's database: an empty tab
   * beside it says data could go in two places (found in the first real run, 2026-12-21). One with tables stays for
   * the lists the owner edits (EB0.8).
   */
  private async dropEmptyDatabase(projectId: string): Promise<void> {
    const [schema] = await this.projects.query<{ content: string }[]>(
      `SELECT content FROM project_files WHERE "projectId" = $1 AND path = $2`,
      [projectId, APP_SCHEMA_PATH],
    );
    if (schema && hasCollections(schema.content)) return;
    await this.projects.query(
      `UPDATE projects SET capabilities = array_remove(capabilities, 'database') WHERE id = $1`,
      [projectId],
    );
  }

  /** EB4.5: the keys the owner saved before it was up. A deploy that needs one sends it too. */
  private async sendSecrets({ projectId, connectionId, ref }: ProjectBackendEntity): Promise<void> {
    if (!connectionId) return;
    try {
      await this.connections.use(connectionId, (api) =>
        this.secrets.sendMissing(projectId, ref, api),
      );
    } catch (error) {
      this.logger.warn(
        `supabase.secrets_failed projectId=${projectId} ${describeSupabaseError(error)}`,
      );
    }
  }

  /** EB3: the site's files point at the backend it has. Whether they do now. */
  async followOnSite(backend: ProjectBackendEntity): Promise<boolean> {
    const { projectId: id, connectionId } = backend;
    try {
      const project = await this.projects.findOne({ where: { id }, select: { userId: true } });
      if (!project || !connectionId) return false;
      return await this.connections.use(connectionId, (api) =>
        this.siteFiles.follow({ id, userId: project.userId }, backend, api),
      );
    } catch (error) {
      this.logger.warn(`supabase.follow_failed projectId=${id} ${describeSupabaseError(error)}`);
      return false;
    }
  }

  private async look(
    api: SupabaseApi,
    backend: ProjectBackendEntity,
  ): Promise<Partial<ProjectBackendEntity>> {
    const project = await api.project(backend.ref);
    const status = backendStatusOf(project.status);
    const facts = { name: project.name, region: project.region, lastError: null };
    if (status !== 'ready') return { ...facts, status };
    const since = backend.startingSince?.getTime() ?? 0;
    if (backend.status === 'starting' && Date.now() - since < SERVICES_GRACE_MS) {
      if (!(await api.healthy(backend.ref))) return { ...facts, status: 'starting' };
    }
    const publishableKey = backend.publishableKey ?? (await this.publishableKey(api, backend.ref));
    const plan = project.organization_slug
      ? await api.plan(project.organization_slug).catch(ignoreUnlessRevoked)
      : null;
    return {
      ...facts,
      status: 'ready',
      startingSince: null,
      publishableKey,
      freePlan: plan === null ? backend.freePlan : plan === 'free',
      lastError:
        project.status === 'ACTIVE_UNHEALTHY' ? 'Supabase says this project isn’t healthy.' : null,
    };
  }

  /** The key browsers use. Only publishable keys: a legacy or secret one is never stored. */
  private async publishableKey(api: SupabaseApi, ref: string): Promise<string> {
    const keys = await api.apiKeys(ref);
    const key =
      keys.find((row) => row.type === 'publishable' && row.api_key)?.api_key ??
      (await api.createPublishableKey(ref, KEY_NAME)).api_key;
    if (!key || !/^sb_publishable_[\w-]{10,200}$/.test(key)) {
      throw new SupabaseApiError('busy', 'The project has no publishable key yet.');
    }
    return key;
  }

  /** Wakes a paused project; the page then follows it like a new one. */
  async wake(project: ProjectEntity): Promise<void> {
    await this.requireAvailable(project);
    const backend = await this.find(project.id);
    if (!backend) throw notConnected();
    if (backend.status !== 'paused') return;
    if (!backend.connectionId) throw toBackendError(new SupabaseApiError('revoked', ''));
    try {
      await this.connections.use(backend.connectionId, (api) => api.restore(backend.ref));
    } catch (error) {
      if (!(error instanceof SupabaseApiError && error.kind === 'uncertain')) {
        throw toBackendError(error);
      }
    }
    await this.backends.update(backend.id, {
      status: 'starting',
      startingSince: new Date(),
      lastCheckedAt: null,
      lastError: null,
    });
  }

  // --- Letting go ----------------------------------------------------------------------------------------------------

  /** Stops using the Supabase project. Its data, functions and settings stay the owner's. */
  async disconnect(project: ProjectEntity): Promise<void> {
    const backend = await this.find(project.id);
    if (!backend) return;
    await this.emails.putBack(backend);
    await this.backends.delete({ id: backend.id });
    if (backend.connectionId) await this.connections.release(backend.connectionId);
    await this.siteFiles.forget(project);
    await this.changes.expireOpen(project.id);
    this.logger.log(`supabase.disconnected projectId=${project.id}`);
  }

  /** The project moved to another account: it keeps its backend, which the new owner approves with their own. */
  static async onTransferInTx(manager: EntityManager, projectId: string): Promise<void> {
    await manager.update(
      ProjectBackendEntity,
      { projectId, status: Not('gone' as const) },
      { connectionId: null, status: 'revoked', lastError: null },
    );
    await SupabaseChangesService.onTransferInTx(manager, projectId);
  }

  /** Before a deleted project's rows go for good. */
  async letGo(projectId: string): Promise<void> {
    const backend = await this.find(projectId);
    if (backend) await this.emails.putBack(backend);
  }

  /** Before an account is deleted: its approvals are given back to Supabase; the rows go with the account. */
  async releaseAccount(userId: string): Promise<void> {
    /* eslint-disable no-await-in-loop -- an account has a couple at most */
    for (const connection of await this.connections.list(userId)) {
      for (const backend of await this.backends.find({ where: { connectionId: connection.id } })) {
        await this.emails.putBack(backend);
        await this.backends.update(backend.id, { connectionId: null });
      }
      await this.connections.release(connection.id, { force: true });
    }
    /* eslint-enable no-await-in-loop */
  }

  // ---------------------------------------------------------------------------------------------------------------

  private async requireAvailable(project: Pick<ProjectEntity, 'userId'>): Promise<void> {
    if (!(await this.availableFor(project))) {
      this.app.require();
      throw new NotFoundException();
    }
  }

  private async requireNotBlocked(project: ProjectEntity): Promise<void> {
    const reason = await this.blockedReason(project);
    if (reason) throw backendError(409, BACKEND_ERROR.BLOCKED, reason);
  }

  private async requireConnection(
    project: ProjectEntity,
    connectionId: string,
  ): Promise<SupabaseConnectionEntity> {
    const connection = await this.connections.find(connectionId, project.userId);
    if (!connection) throw new NotFoundException();
    if (connection.status !== 'ok') throw toBackendError(new SupabaseApiError('revoked', ''));
    return connection;
  }
}

function belongsTo(project: SupabaseProject, connection: SupabaseConnectionEntity): boolean {
  return (
    project.organization_slug === undefined ||
    project.organization_slug === connection.organizationSlug
  );
}

/** A fact that's nice to have: its failure is an unknown, unless it says the approval ended. */
function ignoreUnlessRevoked(error: unknown): null {
  if (error instanceof SupabaseApiError && error.kind === 'revoked') throw error;
  return null;
}

/** Whether an `app/schema.json` holds any table. Unreadable counts as yes: nothing is taken away on a guess. */
export function hasCollections(content: string): boolean {
  try {
    const parsed = JSON.parse(content) as { collections?: unknown };
    return !(
      parsed.collections &&
      typeof parsed.collections === 'object' &&
      Object.keys(parsed.collections).length === 0
    );
  } catch {
    return true;
  }
}
