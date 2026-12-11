import type { AppAllowance } from '@repo/shared/plans';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, type Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import {
  APP_ENVS,
  type AppEnv,
  AppRecordChangeEntity,
  AppRecordEntity,
  ENTITIES,
} from '../database/entities';

export const APP_DB_ROLE = 'orngpages_app';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** SHARED-DATA-PLAN SD1.2: how long a project's data home is remembered (a link change forgets it at once here). */
const HOME_TTL_MS = 10_000;
const MAX_HOMES = 5_000;
/** Per process: every service in it reads the same answer, and a link change made here is forgotten at once. */
const homes = new Map<string, { id: string; expiresAt: number }>();

/** SD1.3: forget the data homes of these projects (after a link starts or ends, or a project moves or is deleted). */
export function forgetDataHomes(...projectIds: string[]): void {
  for (const id of projectIds) homes.delete(id);
}

/** One transaction on the app role with a project and env set. Every query still filters by both (`where`). */
export interface AppScope {
  manager: EntityManager;
  projectId: string;
  env: AppEnv;
  /** `{ projectId, env }` for `find`/`update` conditions, so the filter is never forgotten. */
  where: { projectId: string; env: AppEnv };
  records: Repository<AppRecordEntity>;
  changes: Repository<AppRecordChangeEntity>;
  /** OFFER-PLAN OF6.1: a live project's records safety ceiling, set by `RuntimeDataService.transaction` (read before
   * the transaction's lock) for the visitor writes inside it. */
  recordCeiling?: number;
  /** USAGE-PRICING-PLAN UP0.2: the account's allowance for this env, set the same way for preview writes (the
   * preview's pools follow the owner's plan). */
  allowance?: AppAllowance;
}

/**
 * DYNAMIC-SITES-PLAN DY1.4 (§3.4, Q8): the only way code reads or writes `app_*` tables. Runs `fn` in a transaction as
 * `orngpages_app` (NOBYPASSRLS) with `orngpages.project_id` and `orngpages.env` set, so RLS limits it to one site's
 * data even if a query forgets its filter.
 *
 * With `APP_DATABASE_URL` the role has its own small pool (the `apps` process requires it in production, so that
 * process never holds the main login). Without it, the main login switches role for the transaction (`SET LOCAL ROLE`),
 * which binds RLS the same way; that's development, tests and the `api`/`worker` until the login is set up.
 */
@Injectable()
export class AppDbService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AppDbService.name);
  private own: DataSource | null = null;

  constructor(
    @InjectDataSource() private readonly main: DataSource,
    private readonly config: AppConfigService,
  ) {}

  async onModuleInit(): Promise<void> {
    const { APP_DATABASE_URL, APP_DB_POOL_SIZE } = this.config.get('db');
    if (!APP_DATABASE_URL) {
      return;
    }
    this.own = new DataSource({
      type: 'postgres',
      url: APP_DATABASE_URL,
      entities: ENTITIES,
      synchronize: false,
      migrationsRun: false,
      logging: ['error'],
      extra: { max: APP_DB_POOL_SIZE },
    });
    await this.own.initialize();
    this.logger.log('App database pool ready');
  }

  async onModuleDestroy(): Promise<void> {
    await this.own?.destroy();
  }

  /** True when the app role has its own login and pool. */
  get hasOwnLogin(): boolean {
    return this.own !== null;
  }

  /** TEAMS-PLAN TM8.3: the collections' kinds the live site runs with (the active deployment's), none before a
   * publish. Read from the main login: deployments aren't app data. */
  async publishedKinds(projectId: string): Promise<Record<string, string>> {
    const rows = await this.main.query<{ kinds: Record<string, string> | null }[]>(
      `SELECT (SELECT jsonb_object_agg(c.key, c.value ->> 'kind')
                 FROM jsonb_each(d."appDefinition" -> 'schema' -> 'collections') c) AS kinds
         FROM projects p JOIN deployments d ON d.id = p."activeDeploymentId"
        WHERE p.id = $1`,
      [projectId],
    );
    return rows[0]?.kinds ?? {};
  }

  /**
   * SHARED-DATA-PLAN SD1.2: the project whose data `projectId` uses: its data home when it's linked to one (same owner,
   * home not deleted), else itself. Read through a short cache; `forgetDataHomes` drops an entry when a link changes.
   */
  async dataProjectId(projectId: string): Promise<string> {
    const cached = homes.get(projectId);
    if (cached && cached.expiresAt > Date.now()) return cached.id;
    const rows = await this.main.query<{ id: string }[]>(
      `SELECT h.id FROM projects g JOIN projects h ON h.id = g."dataHomeId"
        WHERE g.id = $1 AND h."userId" = g."userId" AND h."deletedAt" IS NULL`,
      [projectId],
    );
    const id = rows[0]?.id ?? projectId;
    homes.delete(projectId);
    homes.set(projectId, { id, expiresAt: Date.now() + HOME_TTL_MS });
    if (homes.size > MAX_HOMES) homes.delete(homes.keys().next().value!);
    return id;
  }

  /** `withAppScope` on the data `projectId` uses (SD1.2): its home's when it's linked to one. */
  async withDataScope<T>(
    projectId: string,
    env: AppEnv,
    fn: (scope: AppScope) => Promise<T>,
  ): Promise<T> {
    return this.withAppScope(await this.dataProjectId(projectId), env, fn);
  }

  async withAppScope<T>(
    projectId: string,
    env: AppEnv,
    fn: (scope: AppScope) => Promise<T>,
  ): Promise<T> {
    if (!UUID_RE.test(projectId)) {
      throw new Error(`withAppScope: "${projectId}" is not a project id`);
    }
    if (!APP_ENVS.includes(env)) {
      throw new Error(`withAppScope: "${env}" is not an app env`);
    }
    const dataSource = this.own ?? this.main;
    return dataSource.transaction(async (manager) => {
      if (!this.own) {
        await manager.query(`SET LOCAL ROLE ${APP_DB_ROLE}`);
      }
      await manager.query(
        `SELECT set_config('orngpages.project_id', $1, true), set_config('orngpages.env', $2, true)`,
        [projectId, env],
      );
      return fn({
        manager,
        projectId,
        env,
        where: { projectId, env },
        records: manager.getRepository(AppRecordEntity),
        changes: manager.getRepository(AppRecordChangeEntity),
      });
    });
  }
}
