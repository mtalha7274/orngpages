import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  type FunctionAccess,
  functionOfPath,
  SHARED_FUNCTIONS_FOLDER,
  SUPABASE_CONFIG_PATH,
  supabaseOrigin,
} from '@repo/shared/backend';
import type { Repository } from 'typeorm';
import { CodeStoreService } from '../../code/code-store.service';
import { type BackendChangeEntity, ProjectEntity } from '../../database/entities';
import type { LogWriter } from '../../project-log/project-log.service';
import {
  checkFunction,
  functionEntry,
  SCHEDULE_HEADER,
  SCHEDULE_KEY,
  scheduleRefusal,
} from './gate/check-function';
import type { SupabaseApi, SupabaseFunction } from './supabase-api';
import {
  ChangeFailed,
  ChangeRefused,
  type ChangeRunner,
  type ReadyBackend,
  SupabaseChangesService,
} from './supabase-changes.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { SupabaseSecretsService } from './supabase-secrets.service';
import { SupabaseSiteFilesService } from './supabase-site-files.service';

export interface NewDeploy {
  name: string;
  summary: string;
  access: FunctionAccess;
  /** Five cron fields, UTC; with `schedule` only. */
  schedule: string | null;
}

export interface FunctionRemoval {
  name: string;
  summary: string;
}

/** What a removal keeps: no files, no access, and the timer goes with it. */
interface RemovalFacts {
  removed: true;
}

/** What a deploy keeps: enough to run it on a later yes, and to tell what's live from what's in the files. */
interface DeployFacts {
  access: FunctionAccess;
  schedule: string | null;
  secrets: string[];
  fullRights: boolean;
  codeSha: string;
  files: { path: string; content: string }[];
  /** The version that was live before it was sent; 0 for none. */
  before?: number;
}

export interface FunctionState {
  name: string;
  /** Null for one that wasn't deployed from here. */
  access: FunctionAccess | null;
  schedule: string | null;
  /** `changed`: the files differ from what's live. `no-file`: live, without a file in the project. */
  state: 'live' | 'changed' | 'not-deployed' | 'no-file';
  url: string;
  deployedAt: string | null;
}

const VAULT_NAME = 'schedule_key';
const jobName = (name: string) => `function-${name}`;

const codeShaOf = (files: readonly { path: string; content: string }[]) =>
  createHash('sha256')
    .update(
      JSON.stringify(
        files
          .toSorted((a, b) => a.path.localeCompare(b.path))
          .map(({ path, content }) => [path, content]),
      ),
    )
    .digest('hex');

/**
 * EXTERNAL-BACKEND-PLAN EB4.4: the project's server functions, deployed from `supabase/functions/<name>/` to the
 * owner's Supabase. They go live at once (EB6.11). The first time one takes calls without sign-in, skips the access
 * rules or uses one of the owner's keys, that's noted where they see it: no reading of the code proves it's harmless.
 */
@Injectable()
export class SupabaseFunctionsService implements ChangeRunner, OnModuleInit {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly changes: SupabaseChangesService,
    private readonly connections: SupabaseConnectionsService,
    private readonly secrets: SupabaseSecretsService,
    private readonly siteFiles: SupabaseSiteFilesService,
    private readonly code: CodeStoreService,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  onModuleInit(): void {
    this.changes.register('function', this);
  }

  static url(ref: string, name: string): string {
    return `${supabaseOrigin(ref)}/functions/v1/${name}`;
  }

  async deploy(
    project: ProjectEntity,
    input: NewDeploy,
    writer: LogWriter,
  ): Promise<BackendChangeEntity> {
    const backend = await this.changes.ready(project.id);
    if ((input.access === 'schedule') !== (input.schedule !== null)) {
      throw new ChangeRefused(
        input.schedule === null
          ? 'Give the times it runs at (schedule), like "0 18 * * *".'
          : 'Only a function with access "schedule" has times.',
      );
    }
    const badTimes = input.schedule ? scheduleRefusal(input.schedule) : null;
    if (badTimes) throw new ChangeRefused(badTimes);
    const files = await this.code.readFiles(project.id);
    const check = await checkFunction(input.name, input.access, files);
    if (check.refusals.length > 0) throw new ChangeRefused(check.refusals.join('\n\n'));
    const there = await this.connections.use(backend.connectionId, (api) =>
      this.secrets.sendMissing(project.id, backend.ref, api, check.secrets),
    );
    const missing = check.secrets.filter((name) => !there.includes(name));
    if (missing.length > 0) {
      throw new ChangeRefused(
        `The function reads ${missing.join(', ')}, which ${missing.length === 1 ? 'isn’t' : 'aren’t'} set. The owner adds ${missing.length === 1 ? 'it' : 'them'} on the Secrets page; then deploy again.`,
      );
    }
    const facts: DeployFacts = {
      access: input.access,
      schedule: input.schedule,
      secrets: check.secrets,
      fullRights: check.fullRights,
      codeSha: codeShaOf(check.files),
      files: check.files,
    };
    const [last] = await this.changes.lastApplied(project.id, backend.ref, 'function', [
      input.name,
    ]);
    return this.changes.submit(
      project,
      backend,
      {
        kind: 'function',
        name: input.name,
        summary: input.summary,
        sha256: createHash('sha256')
          .update(JSON.stringify([facts.access, facts.schedule, facts.codeSha]))
          .digest('hex'),
        // EB6.11: noted for the owner, who saved the keys for this app's functions; nothing there is lost or opened.
        risks: deployRisks(input.name, facts, deployOf(last)),
        asks: false,
        payload: { ...facts },
        repeat: 'again',
      },
      writer,
    );
  }

  /**
   * EB1.3 (2026-12-22): takes a function off the connected Supabase, its timer with it. Nothing is lost that a deploy
   * can't bring back, so it runs at once. Its folder stays unless the AI deletes it.
   */
  async remove(
    project: ProjectEntity,
    input: FunctionRemoval,
    writer: LogWriter,
  ): Promise<BackendChangeEntity> {
    const backend = await this.changes.ready(project.id);
    const live = await this.connections.use(backend.connectionId, (api) =>
      api.functions(backend.ref),
    );
    if (!live.some((row) => row.slug === input.name)) {
      throw new ChangeRefused(`No function called ${input.name} is live on Supabase.`);
    }
    const facts: RemovalFacts = { removed: true };
    return this.changes.submit(
      project,
      backend,
      {
        kind: 'function',
        name: input.name,
        summary: input.summary,
        sha256: createHash('sha256').update('removed').digest('hex'),
        risks: [],
        asks: false,
        payload: { ...facts },
        repeat: 'again',
      },
      writer,
    );
  }

  // --- Running it ------------------------------------------------------------------------------------------------------

  async run(change: BackendChangeEntity, backend: ReadyBackend, api: SupabaseApi): Promise<void> {
    const { ref } = backend;
    if ((change.payload as Partial<RemovalFacts>).removed) {
      // The timer first: one left behind would call a function that isn't there every few minutes.
      await this.setTimer(api, ref, change.name, null);
      await api.deleteFunction(ref, change.name);
      return;
    }
    const facts = change.payload as unknown as DeployFacts;
    const there = await this.secrets.sendMissing(change.projectId, ref, api, facts.secrets);
    const missing = facts.secrets.filter((name) => !there.includes(name));
    if (missing.length > 0) {
      throw new ChangeFailed(`${missing.join(', ')} isn’t on the Secrets page any more.`);
    }
    if (facts.schedule) await this.scheduleKey(api, ref, there.includes(SCHEDULE_KEY));
    await this.changes.note(change, { before: versionOf(await api.functions(ref), change.name) });
    await api.deployFunction(ref, {
      slug: change.name,
      entrypoint: functionEntry(change.name),
      // Supabase itself turns away calls without a signed-in visitor.
      verifyJwt: facts.access === 'signed-in',
      files: facts.files,
    });
    await this.setTimer(api, ref, change.name, facts.schedule);
  }

  async ran(
    change: BackendChangeEntity,
    { ref }: ReadyBackend,
    api: SupabaseApi,
  ): Promise<boolean> {
    if ((change.payload as Partial<RemovalFacts>).removed) {
      if ((await api.functions(ref)).some((row) => row.slug === change.name)) return false;
      await this.setTimer(api, ref, change.name, null);
      return true;
    }
    const { before, schedule } = change.payload as unknown as DeployFacts;
    if (before === undefined) return false;
    if (versionOf(await api.functions(ref), change.name) <= before) return false;
    await this.setTimer(api, ref, change.name, schedule);
    return true;
  }

  async save(change: BackendChangeEntity, { ref }: ReadyBackend): Promise<boolean> {
    const project = await this.projects.findOne({
      where: { id: change.projectId },
      select: { id: true, userId: true },
    });
    if (!project) return true;
    // Its files are in the project's history; the hash stays, to tell what's live.
    await this.changes.note(change, { files: [] });
    const files = await this.code.readFiles(project.id);
    const deployed = await this.changes.lastApplied(
      project.id,
      ref,
      'function',
      functionNames(files),
    );
    const content = configToml(
      ref,
      deployed.flatMap((row) => {
        const facts = deployOf(row);
        return facts ? [{ name: row.name, access: facts.access, schedule: facts.schedule }] : [];
      }),
    );
    if (files.get(SUPABASE_CONFIG_PATH) === content) return true;
    return this.siteFiles.save(
      project,
      [{ kind: 'write', path: SUPABASE_CONFIG_PATH, content }],
      `Deployed ${change.name}`,
    );
  }

  /**
   * The key a timer calls with, made here, kept by Supabase in two places (the functions' keys and the database's
   * Vault) and nowhere else. It opens the project's scheduled functions, not its data.
   */
  private async scheduleKey(api: SupabaseApi, ref: string, there: boolean): Promise<void> {
    await api.platformQuery(ref, 'create extension if not exists pg_cron with schema pg_catalog');
    await api.platformQuery(ref, 'create extension if not exists pg_net');
    const [kept] = await api.platformQuery(ref, 'select id from vault.secrets where name = $1', [
      VAULT_NAME,
    ]);
    if (kept && there) return;
    const value = randomBytes(32).toString('hex');
    await api.setSecrets(ref, [{ name: SCHEDULE_KEY, value }]);
    if (kept) await api.platformQuery(ref, 'select vault.update_secret($1, $2)', [kept.id, value]);
    else await api.platformQuery(ref, 'select vault.create_secret($1, $2)', [value, VAULT_NAME]);
  }

  private async setTimer(
    api: SupabaseApi,
    ref: string,
    name: string,
    schedule: string | null,
  ): Promise<void> {
    if (schedule === null) {
      // A project without a timer has no `cron` tables to look in.
      const [on] = await api.platformQuery(
        ref,
        `select to_regclass('cron.job') is not null as "on"`,
      );
      if (!on?.on) return;
      await api.platformQuery(
        ref,
        'select cron.unschedule(jobname) from cron.job where jobname = $1',
        [jobName(name)],
      );
      return;
    }
    await api.platformQuery(ref, 'select cron.schedule($1, $2, $3)', [
      jobName(name),
      schedule,
      `select net.http_post(
  url := '${SupabaseFunctionsService.url(ref, name)}',
  headers := jsonb_build_object('Content-Type', 'application/json', '${SCHEDULE_HEADER}',
    (select decrypted_secret from vault.decrypted_secrets where name = '${VAULT_NAME}')),
  body := '{}'::jsonb,
  timeout_milliseconds := 60000)`,
    ]);
  }

  // --- What's live -----------------------------------------------------------------------------------------------------

  async states(
    projectId: string,
    ref: string,
    files: ReadonlyMap<string, string>,
    api: SupabaseApi,
  ): Promise<FunctionState[]> {
    const live = await api.functions(ref);
    const names = [
      ...new Set([...functionNames(files), ...live.map((row) => row.slug)]),
    ].toSorted();
    const deployed = new Map(
      (await this.changes.lastApplied(projectId, ref, 'function', names)).map((row) => [
        row.name,
        row,
      ]),
    );
    return Promise.all(
      names.map(async (name): Promise<FunctionState> => {
        const row = deployed.get(name);
        const facts = deployOf(row);
        const isLive = live.some((entry) => entry.slug === name);
        return {
          name,
          access: facts?.access ?? null,
          schedule: isLive ? (facts?.schedule ?? null) : null,
          state: await this.stateOf(name, files, isLive, facts),
          url: SupabaseFunctionsService.url(ref, name),
          deployedAt: isLive ? (row?.appliedAt?.toISOString() ?? null) : null,
        };
      }),
    );
  }

  private async stateOf(
    name: string,
    files: ReadonlyMap<string, string>,
    live: boolean,
    facts: DeployFacts | null,
  ): Promise<FunctionState['state']> {
    if (!files.has(functionEntry(name))) return 'no-file';
    if (!live) return 'not-deployed';
    if (!facts) return 'changed';
    const now = await checkFunction(name, facts.access, files);
    return now.files.length > 0 && codeShaOf(now.files) === facts.codeSha ? 'live' : 'changed';
  }
}

/** The deploy a row describes; null for a removal (or none). */
const deployOf = (row: BackendChangeEntity | undefined | null): DeployFacts | null =>
  row && !(row.payload as Partial<RemovalFacts>).removed
    ? (row.payload as unknown as DeployFacts)
    : null;

const versionOf = (live: SupabaseFunction[], name: string) =>
  live.find((row) => row.slug === name)?.version ?? 0;

/** The functions a project has files for. */
export function functionNames(files: ReadonlyMap<string, string>): string[] {
  const names = new Set<string>();
  for (const path of files.keys()) {
    const name = functionOfPath(path);
    if (name && name !== SHARED_FUNCTIONS_FOLDER) names.add(name);
  }
  return [...names].toSorted();
}

/** What's new for the owner in this deploy; nothing when they said yes to as much before. */
function deployRisks(name: string, now: DeployFacts, last: DeployFacts | null): string[] {
  const risks: string[] = [];
  if (now.access === 'public' && last?.access !== 'public')
    risks.push(`Anyone on the internet can call the function ${name}, without signing in.`);
  if (now.access === 'webhook' && last?.access !== 'webhook' && last?.access !== 'public')
    risks.push(
      `The function ${name} takes calls from another service, which doesn’t sign in. It’s the function that checks who sent them.`,
    );
  if (now.fullRights && !last?.fullRights)
    risks.push(
      `The function ${name} skips the access rules: it can read and change everything in the database.`,
    );
  const keys = now.secrets.filter((key) => !last?.secrets.includes(key));
  if (keys.length > 0)
    risks.push(
      `The function ${name} can use your ${keys.length === 1 ? 'key' : 'keys'} ${keys.join(', ')}.`,
    );
  return risks;
}

/** Supabase's own settings file, so the project can also be deployed with Supabase's command line. */
export function configToml(
  ref: string,
  functions: { name: string; access: FunctionAccess; schedule: string | null }[],
): string {
  const blocks = functions
    .toSorted((a, b) => a.name.localeCompare(b.name))
    .map(({ name, access, schedule }) =>
      [
        `[functions.${name}]`,
        ...(schedule ? [`# Runs on a timer in the database (pg_cron, UTC): ${schedule}`] : []),
        `verify_jwt = ${access === 'signed-in'}`,
      ].join('\n'),
    );
  return `${['# Written by the platform after each deploy.', `project_id = "${ref}"`, ...blocks].join('\n\n')}\n`;
}
