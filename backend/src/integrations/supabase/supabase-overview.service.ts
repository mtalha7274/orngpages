import type {
  BackendOverviewDto,
  SignInEmails,
  SignInMethod,
  TableAccess,
} from '@repo/shared/backend';
import { Injectable, Logger } from '@nestjs/common';
import { CodeStoreService } from '../../code/code-store.service';
import type { BackendChangeEntity, BackendStepEntity } from '../../database/entities';
import { SiteSecretsService } from '../../secrets/site-secrets.service';
import { type Catalog, type CatalogProblem, catalogProblems, tableAccess } from './gate/catalog';
import { describeSupabaseError, type SupabaseApi } from './supabase-api';
import {
  BackendNotReady,
  type ReadyBackend,
  SupabaseChangesService,
} from './supabase-changes.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { SupabaseEmailsService } from './supabase-emails.service';
import { SupabaseDatabaseService } from './supabase-database.service';
import { type FunctionState, SupabaseFunctionsService } from './supabase-functions.service';
import { GOOGLE_STEP } from './supabase-sign-in.service';
import { SupabaseStepsService, toBackendStep } from './supabase-steps.service';

export interface SignInState {
  email: boolean;
  google: boolean;
  newAccounts: 'open' | 'closed';
  /** What the AI set up here; null when it never did. */
  methods: SignInMethod[] | null;
  emails: SignInEmails;
}

export interface BackendOverview {
  catalog: Catalog;
  access: TableAccess[];
  problems: CatalogProblem[];
  functions: FunctionState[];
  signIn: SignInState;
  /** Visitors with an account; null when it couldn't be counted. */
  accounts: number | null;
}

/** EXTERNAL-BACKEND-PLAN EB4: what's in a backend, for the owner's AI, the Supabase page and the checks. */
@Injectable()
export class SupabaseOverviewService {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly changes: SupabaseChangesService,
    private readonly connections: SupabaseConnectionsService,
    private readonly database: SupabaseDatabaseService,
    private readonly functions: SupabaseFunctionsService,
    private readonly emails: SupabaseEmailsService,
    private readonly steps: SupabaseStepsService,
    private readonly secrets: SiteSecretsService,
    private readonly code: CodeStoreService,
  ) {}

  /** Read from Supabase now. */
  read(projectId: string, backend: ReadyBackend): Promise<BackendOverview> {
    return this.connections.use(backend.connectionId, async (api) => {
      const files = await this.code.readFiles(projectId);
      const [catalog, functions, signIn, accounts] = await Promise.all([
        this.database.catalog(api, backend.ref),
        this.functions.states(projectId, backend.ref, files, api),
        this.signIn(projectId, backend, api),
        this.accounts(api, backend.ref),
      ]);
      const [access, problems] = await Promise.all([
        tableAccess(catalog),
        catalogProblems(catalog),
      ]);
      return { catalog, access, problems, functions, signIn, accounts };
    });
  }

  private async signIn(
    projectId: string,
    backend: ReadyBackend,
    api: SupabaseApi,
  ): Promise<SignInState> {
    const [now, [last]] = await Promise.all([
      api.authConfig(backend.ref),
      this.changes.lastApplied(projectId, backend.ref, 'sign_in', ['sign_in']),
    ]);
    const google = now.external_google_enabled === true;
    if (google) await this.steps.done(projectId, GOOGLE_STEP);
    return {
      email: now.external_email_enabled !== false,
      google,
      newAccounts: now.disable_signup === true ? 'closed' : 'open',
      methods: last ? (last.payload as { methods: SignInMethod[] }).methods : null,
      emails: this.emails.senderOf(now),
    };
  }

  private async accounts(api: SupabaseApi, ref: string): Promise<number | null> {
    try {
      const [row] = await api.read(ref, 'select count(*)::int as people from auth.users');
      return typeof row?.people === 'number' ? row.people : null;
    } catch (error) {
      this.logger.warn(`supabase.accounts_failed ${describeSupabaseError(error)}`);
      return null;
    }
  }

  /** For the Supabase page: what's there now when Supabase answers, and the owner's checklist always. */
  async page(projectId: string): Promise<BackendOverviewDto> {
    const now = await this.now(projectId);
    // After it: seeing Google sign-in on ticks off its step.
    const steps = (await this.steps.list(projectId)).map(toBackendStep);
    return { now, steps };
  }

  private async now(projectId: string): Promise<BackendOverviewDto['now']> {
    try {
      const found = await this.read(projectId, await this.changes.ready(projectId));
      return {
        access: found.access,
        problems: found.problems.map((row) => row.message),
        functions: found.functions.map(({ name, access, schedule, state, deployedAt }) => ({
          name,
          access,
          schedule,
          state,
          deployedAt,
        })),
        signIn: found.signIn,
        accounts: found.accounts,
      };
    } catch (error) {
      if (!(error instanceof BackendNotReady)) {
        this.logger.warn(
          `supabase.overview_failed projectId=${projectId} ${describeSupabaseError(error)}`,
        );
      }
      return null;
    }
  }

  /** What we know without asking Supabase. */
  async kept(projectId: string): Promise<{
    steps: BackendStepEntity[];
    changes: BackendChangeEntity[];
    secretNames: string[];
  }> {
    const [steps, changes, secrets] = await Promise.all([
      this.steps.list(projectId),
      this.changes.list(projectId),
      this.secrets.list(projectId),
    ]);
    return { steps, changes, secretNames: secrets.map((row) => row.name) };
  }
}
