import { SUPABASE_PRICING_URL, supabaseOrigin, type TableAccess } from '@repo/shared/backend';
import type { PublishWarning } from '@repo/shared/publish';
import { Injectable, Logger } from '@nestjs/common';
import type { ProjectBackendEntity, ProjectEntity } from '../../database/entities';
import type { Catalog, CatalogTable } from './gate/catalog';
import { describeSupabaseError } from './supabase-api';
import { SupabaseBackendService } from './supabase-backend.service';
import {
  BackendNotReady,
  NOT_READY,
  type ReadyBackend,
  SupabaseChangesService,
} from './supabase-changes.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { SupabaseEmailsService } from './supabase-emails.service';
import { type BackendOverview, SupabaseOverviewService } from './supabase-overview.service';

export interface BackendCheck {
  blocking: string[];
  warnings: PublishWarning[];
  /** Null when Supabase couldn't be asked. */
  access: TableAccess[] | null;
}

const PROBE_TIMEOUT_MS = 10_000;
const PROBES_AT_ONCE = 8;
const MAX_PROBES = 60;
const ADVISOR_WAIT_MS = 8_000;
const MAX_ADVICE = 3;
/** Said by our own checks already, in the owner's words. */
const COVERED_LINTS = new Set(['rls_disabled_in_public', 'security_definer_view']);

const listed = (names: string[]) =>
  names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/**
 * EXTERNAL-BACKEND-PLAN EB4.7: before a Supabase project goes live, and every day after: the database's own catalog is
 * read again (the owner or another tool may have changed it), then every table and private bucket is tried as a
 * stranger with the public key. Reads only.
 */
@Injectable()
export class SupabasePublishCheckService {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly backends: SupabaseBackendService,
    private readonly changes: SupabaseChangesService,
    private readonly overview: SupabaseOverviewService,
    private readonly connections: SupabaseConnectionsService,
    private readonly emails: SupabaseEmailsService,
  ) {}

  /** Null for a project on the built-in backend. */
  async check(project: ProjectEntity): Promise<BackendCheck | null> {
    const backend = await this.backends.find(project.id);
    if (!backend) return null;
    let ready: ReadyBackend;
    let now: BackendOverview;
    try {
      ready = await this.changes.ready(project.id);
      now = await this.overview.read(project.id, ready);
    } catch (error) {
      if (!(error instanceof BackendNotReady)) {
        this.logger.warn(
          `supabase.publish_check_failed projectId=${project.id} ${describeSupabaseError(error)}`,
        );
      }
      return this.notChecked(project, backend, error);
    }
    const [open, advice, kept] = await Promise.all([
      this.asStranger(ready, now),
      this.advice(ready),
      this.overview.kept(project.id),
    ]);
    const known = now.problems.filter((problem) => problem.blocks);
    const warnings: PublishWarning[] = [
      ...now.problems
        .filter((problem) => !problem.blocks)
        .map((problem) => ({ code: 'SUPABASE_RULES', message: problem.message })),
      ...open.buckets.map((name) => ({
        code: 'SUPABASE_FILES',
        message: `Anyone can list the files in the private folder “${name}”.`,
      })),
      ...advice,
      ...functionWarnings(now),
      ...emailWarnings(now, this.emails.possible),
    ];
    const steps = kept.steps.filter((step) => step.doneAt === null);
    if (steps.length > 0) {
      warnings.push({
        code: 'SUPABASE_OWNER_STEPS',
        message: `Still to do on the Supabase page, under Integrations: ${listed(steps.slice(0, 3).map((step) => `“${step.title}”`))}${steps.length > 3 ? ` and ${steps.length - 3} more` : ''}.`,
      });
    }
    if (backend.freePlan) {
      warnings.push({
        code: 'SUPABASE_FREE_PLAN',
        message: `Supabase’s free plan pauses a project after about a week without visitors, and your app stops working until you wake it. Their paid plan never pauses: ${SUPABASE_PRICING_URL}`,
      });
    }
    return {
      blocking: [
        ...known.map((problem) => problem.message),
        ...open.tables
          .filter((name) => !known.some((problem) => problem.key === `open:${name}`))
          .map(
            (name) =>
              `Anyone can read ${name} without signing in, though its rules look like they don’t allow it.`,
          ),
      ],
      warnings,
      access: now.access,
    };
  }

  /**
   * A first publish waits until the rules can be read. An update to a live site doesn't: the data is as reachable as it
   * was, and a site that can't be updated while Supabase is paused helps nobody.
   */
  private async notChecked(
    project: ProjectEntity,
    backend: ProjectBackendEntity,
    error: unknown,
  ): Promise<BackendCheck> {
    const status =
      error instanceof BackendNotReady
        ? (error.status ?? backend.status)
        : (await this.backends.check(backend)).status;
    const reason = NOT_READY[status === 'ready' ? 'unreachable' : status];
    return project.status === 'PUBLISHED'
      ? {
          blocking: [],
          warnings: [
            {
              code: 'SUPABASE_NOT_CHECKED',
              message: `Your data’s access rules weren’t checked. ${reason}`,
            },
          ],
          access: null,
        }
      : { blocking: [reason], warnings: [], access: null };
  }

  /** What a stranger really gets, where the rules say they get nothing. */
  private async asStranger(
    backend: ReadyBackend,
    now: BackendOverview,
  ): Promise<{ tables: string[]; buckets: string[] }> {
    const tables = closedTables(now.catalog, now.access).slice(0, MAX_PROBES);
    const buckets = now.catalog.buckets.filter((bucket) => !bucket.public).slice(0, MAX_PROBES);
    const origin = supabaseOrigin(backend.ref);
    const headers = { apikey: backend.publishableKey, 'content-type': 'application/json' };
    const [openTables, openBuckets] = await Promise.all([
      this.probe(tables, ({ name }) => [
        `${origin}/rest/v1/${encodeURIComponent(name)}?select=*&limit=1`,
        { headers },
      ]),
      this.probe(buckets, ({ id }) => [
        `${origin}/storage/v1/object/list/${encodeURIComponent(id)}`,
        { method: 'POST', headers, body: JSON.stringify({ prefix: '', limit: 1 }) },
      ]),
    ]);
    return {
      tables: openTables.map((table) => table.name),
      buckets: openBuckets.map((bucket) => bucket.id),
    };
  }

  /** The ones that answered with at least one row. No answer proves nothing, and the catalog was read already. */
  private async probe<T>(items: T[], request: (item: T) => [string, RequestInit]): Promise<T[]> {
    const open: T[] = [];
    for (let at = 0; at < items.length; at += PROBES_AT_ONCE) {
      const some = items.slice(at, at + PROBES_AT_ONCE);
      // eslint-disable-next-line no-await-in-loop -- a few at a time: it's the owner's database
      const answers = await Promise.all(some.map((item) => hasRows(...request(item))));
      open.push(...some.filter((_, index) => answers[index]));
    }
    return open;
  }

  /** Supabase's own security advisor. Its API is marked experimental, so it only advises, and may stay silent. */
  private async advice(backend: ReadyBackend): Promise<PublishWarning[]> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<[]>((resolve) => {
      timer = setTimeout(() => resolve([]), ADVISOR_WAIT_MS);
    });
    const asked = this.connections
      .use(backend.connectionId, (api) => api.securityAdvisor(backend.ref))
      .catch((error: unknown) => {
        this.logger.warn(`supabase.advisor_failed ${describeSupabaseError(error)}`);
        return [];
      });
    try {
      const lints = await Promise.race([asked, late]);
      return lints
        .filter((lint) => lint.level === 'ERROR' && !COVERED_LINTS.has(lint.name))
        .slice(0, MAX_ADVICE)
        .map((lint) => ({
          code: 'SUPABASE_ADVISOR',
          message: `Supabase’s security check says: ${(lint.detail || lint.title).slice(0, 300)}`,
        }));
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Tables a stranger shouldn't get a single row from. A view can't be judged: it shows what its tables' rules allow. */
function closedTables(catalog: Catalog, access: TableAccess[]): CatalogTable[] {
  const readable = new Set(
    access
      .filter((row) => row.read === 'anyone' || row.read === 'some-anyone')
      .map((row) => row.table),
  );
  return catalog.tables.filter(
    (table) =>
      table.schema === 'public' &&
      !table.extension &&
      !readable.has(table.name) &&
      !(table.kind === 'view' && table.invoker && table.anon.includes('select')),
  );
}

function functionWarnings({ functions }: BackendOverview): PublishWarning[] {
  const changed = functions.filter((row) => row.state === 'changed').map((row) => row.name);
  const missing = functions.filter((row) => row.state === 'not-deployed').map((row) => row.name);
  return [
    ...(changed.length > 0
      ? [
          {
            code: 'SUPABASE_FUNCTIONS_CHANGED',
            message: `The code of ${listed(changed)} changed since it went live on Supabase. Ask your AI to deploy it again.`,
          },
        ]
      : []),
    ...(missing.length > 0
      ? [
          {
            code: 'SUPABASE_FUNCTIONS_MISSING',
            message: `${listed(missing)} ${missing.length === 1 ? 'isn’t' : 'aren’t'} live on Supabase yet. Ask your AI to deploy ${missing.length === 1 ? 'it' : 'them'}.`,
          },
        ]
      : []),
  ];
}

/** `possible`: this server can send them itself, so setting sign-in up again would. */
function emailWarnings({ signIn }: BackendOverview, possible: boolean): PublishWarning[] {
  const byEmail = signIn.methods?.some((method) => method !== 'google') ?? false;
  return byEmail && signIn.emails === 'supabase'
    ? [
        {
          code: 'SUPABASE_EMAILS',
          message: `Visitors may not get their sign-in emails: Supabase’s own sender sends only 2 an hour, in Supabase’s name. ${
            possible ? 'Ask your AI to set up sign-in again, or add' : 'Add'
          } your email service on Supabase (Authentication, then Emails).`,
        },
      ]
    : [];
}

/** A list with something in it. Only its first bytes are read: rows aren't ours to load. */
async function hasRows(url: string, init: RequestInit): Promise<boolean> {
  try {
    const response = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    const reader = response.ok ? response.body?.getReader() : undefined;
    if (!reader) {
      await response.body?.cancel();
      return false;
    }
    let start = '';
    while (start.replaceAll(/\s/g, '').length < 2) {
      // eslint-disable-next-line no-await-in-loop -- one stream
      const { done, value } = await reader.read();
      if (done) break;
      start += new TextDecoder().decode(value);
    }
    await reader.cancel();
    return /^\s*\[\s*\{/.test(start);
  } catch {
    return false;
  }
}
