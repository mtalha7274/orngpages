import { createHash } from 'node:crypto';
import { type SignInMethod, supabaseDashboardUrl, supabaseOrigin } from '@repo/shared/backend';
import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { AppConfigService } from '../../config/app-config.service';
import {
  type BackendChangeEntity,
  ProjectBackendEntity,
  ProjectEntity,
} from '../../database/entities';
import { previewHostSuffix, previewIdLabel } from '../../preview/preview-token';
import type { LogSigner } from '../../project-log/project-log.service';
import { computeLiveUrl } from '../../projects/live-url';
import { describeSupabaseError, type SupabaseApi } from './supabase-api';
import {
  type ChangeRunner,
  type ReadyBackend,
  SupabaseChangesService,
} from './supabase-changes.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { type AuthConfig, SupabaseEmailsService } from './supabase-emails.service';
import { SupabaseStepsService } from './supabase-steps.service';

export interface NewSignIn {
  methods: SignInMethod[];
  /** `closed`: only people the owner adds on Supabase get an account. */
  newAccounts: 'open' | 'closed';
}

/** The one name a project's sign-in setup goes by. */
const NAME = 'sign_in';
export const GOOGLE_STEP = 'google-sign-in';
const EMAIL_METHODS: ReadonlySet<SignInMethod> = new Set(['email-link', 'email-code', 'password']);
const MIN_PASSWORD = 8;
const CODE_DIGITS = 6;
const MAX_EMAIL_AGE_SECONDS = 3_600;

/** What Supabase puts there itself; anything else is the owner's own address, which we leave. */
const DEFAULT_SITE_URL_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/;

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const listOf = (value: unknown) =>
  text(value)
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);

/**
 * EXTERNAL-BACKEND-PLAN EB4, EB6.4: how visitors sign in on an owner's Supabase, and the addresses they may come back to.
 * Only adds: a method or an address someone else put there stays, since another app may use it.
 */
@Injectable()
export class SupabaseSignInService implements ChangeRunner, OnModuleInit {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly changes: SupabaseChangesService,
    private readonly connections: SupabaseConnectionsService,
    private readonly steps: SupabaseStepsService,
    private readonly emails: SupabaseEmailsService,
    private readonly config: AppConfigService,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  onModuleInit(): void {
    this.changes.register('sign_in', this);
  }

  async setUp(
    project: ProjectEntity,
    input: NewSignIn,
    writer: LogSigner,
  ): Promise<BackendChangeEntity> {
    const backend = await this.changes.ready(project.id);
    const now = await this.connections.use(backend.connectionId, (api) =>
      api.authConfig(backend.ref),
    );
    const wanted: NewSignIn = {
      methods: [...new Set(input.methods)].toSorted((a, b) => a.localeCompare(b)),
      newAccounts: input.newAccounts,
    };
    const risks: string[] = [];
    let asks = false;
    // Nobody closed a new project's sign-up: only opening one that was closed is news. Closed on Supabase itself, that
    // was the owner's own choice; closed from here, it was this app's (EB6.11).
    if (now.disable_signup === true && wanted.newAccounts === 'open') {
      const [last] = await this.changes.lastApplied(project.id, backend.ref, 'sign_in', [NAME]);
      asks = (last?.payload as Partial<NewSignIn> | undefined)?.newAccounts !== 'closed';
      risks.push('Anyone can make an account. Until now only people you added could sign in.');
    }
    if (now.disable_signup !== true && wanted.newAccounts === 'closed') {
      const shared = await this.sharedWith(project, backend.ref);
      if (shared) {
        asks = true;
        risks.push(
          `Nobody can make a new account any more, in “${shared}” too: it uses the same Supabase project.`,
        );
      }
    }
    return this.changes.submit(
      project,
      backend,
      {
        kind: 'sign_in',
        name: NAME,
        summary: summaryOf(wanted),
        sha256: createHash('sha256').update(JSON.stringify(wanted)).digest('hex'),
        risks,
        asks,
        payload: { ...wanted },
        repeat: 'again',
      },
      writer,
    );
  }

  private async sharedWith(project: ProjectEntity, ref: string): Promise<string | null> {
    const [other] = await this.projects.query<{ name: string }[]>(
      `SELECT p.name FROM project_backends b JOIN projects p ON p.id = b."projectId"
        WHERE b.ref = $1 AND p.id <> $2 AND p."userId" = $3 AND p."deletedAt" IS NULL LIMIT 1`,
      [ref, project.id, project.userId],
    );
    return other?.name ?? null;
  }

  // --- Running it ------------------------------------------------------------------------------------------------------

  async run(change: BackendChangeEntity, backend: ReadyBackend, api: SupabaseApi): Promise<void> {
    const project = await this.projects.findOneByOrFail({ id: change.projectId });
    const wanted = change.payload as unknown as NewSignIn;
    await this.write(api, backend, project, wanted);
  }

  async ran(
    change: BackendChangeEntity,
    backend: ReadyBackend,
    api: SupabaseApi,
  ): Promise<boolean> {
    const now = await api.authConfig(backend.ref);
    return Object.keys(signInPatch(now, change.payload as unknown as NewSignIn)).length === 0;
  }

  /** Google asks for a client only the owner can make: the steps, with the exact values. */
  async save(
    change: BackendChangeEntity,
    { ref }: ReadyBackend,
    api: SupabaseApi,
  ): Promise<boolean> {
    if (!(change.payload as unknown as NewSignIn).methods.includes('google')) return true;
    if ((await api.authConfig(ref)).external_google_enabled === true) {
      await this.steps.done(change.projectId, GOOGLE_STEP);
      return true;
    }
    await this.steps.put(change.projectId, [googleStep(ref)], null);
    return true;
  }

  // --- Addresses -------------------------------------------------------------------------------------------------------

  /**
   * EB6.4: the live address changed (published, a custom domain connected or let go): Supabase's list follows. Only for
   * a project whose sign-in was set up from here. `always` looks at Supabase even when nothing moved here (the daily
   * check). Throws what Supabase answers; the daily check tries again.
   */
  async followAddresses(projectId: string, { always = false } = {}): Promise<void> {
    const backend = await this.backends.findOne({ where: { projectId, status: 'ready' } });
    if (!backend?.connectionId || backend.addresses.length === 0) return;
    const project = await this.projects.findOne({ where: { id: projectId } });
    if (!project) return;
    const addresses = this.addressesOf(project);
    if (!always && JSON.stringify(addresses) === JSON.stringify(backend.addresses)) return;
    await this.connections.use(backend.connectionId, (api) =>
      this.write(api, backend, project, null),
    );
  }

  /** The same where nobody waits for an answer: the daily check tries again within the hour. */
  async followAddressesSafely(projectId: string, options?: { always?: boolean }): Promise<void> {
    try {
      await this.followAddresses(projectId, options);
    } catch (error) {
      this.logger.warn(
        `supabase.addresses_failed projectId=${projectId} ${describeSupabaseError(error)}`,
      );
      await this.backends.update({ projectId }, { nextCheckAt: () => 'now()' });
    }
  }

  /** How visitors sign in and the addresses it has now, in one request; then who sends the emails. */
  private async write(
    api: SupabaseApi,
    backend: ProjectBackendEntity,
    project: ProjectEntity,
    wanted: NewSignIn | null,
  ): Promise<void> {
    const now = await api.authConfig(backend.ref);
    const addresses = this.addressesOf(project);
    const before = backend.addresses;
    const byEmail = wanted?.methods.some((method) => EMAIL_METHODS.has(method)) ?? false;
    const patch = {
      ...(wanted ? signInPatch(now, wanted) : {}),
      ...addressPatch(now, before, addresses, this.liveUrl(project), this.appUrl),
    };
    // Old and new are both kept until Supabase has the new ones: one we forgot could never be taken out again.
    await this.remember(backend, [...new Set([...before, ...addresses])]);
    if (Object.keys(patch).length > 0) await api.updateAuthConfig(backend.ref, patch);
    await this.remember(backend, addresses);
    await this.emails.take(api, backend, now, byEmail);
  }

  /**
   * Where a sign-in may come back to: the live site, and this project's own previews. A preview's address begins with
   * the project's id and changes with the hour, so it's a pattern no other project's preview fits.
   */
  addressesOf(project: ProjectEntity): string[] {
    const api = new URL(this.config.get('core').API_URL);
    const port = api.port ? `:${api.port}` : '';
    const preview = `${api.protocol}//${previewIdLabel(project.id)}*${previewHostSuffix(this.config)}${port}`;
    const live = this.liveUrl(project);
    return [...(live ? [live] : []), preview].flatMap((origin) => [origin, `${origin}/**`]);
  }

  private liveUrl(project: ProjectEntity): string | null {
    return computeLiveUrl(project, this.config.get('core'))?.replace(/\/+$/, '') ?? null;
  }

  private get appUrl(): string {
    return this.config.get('core').APP_URL.replace(/\/+$/, '');
  }

  private async remember(backend: ProjectBackendEntity, addresses: string[]): Promise<void> {
    await this.backends.update({ id: backend.id, ref: backend.ref }, { addresses });
    backend.addresses = addresses;
  }
}

/** What's left to change so visitors can sign in like this; empty when it's all there. */
export function signInPatch(now: AuthConfig, { methods, newAccounts }: NewSignIn): AuthConfig {
  const wanted: AuthConfig = { disable_signup: newAccounts === 'closed' };
  if (methods.some((method) => EMAIL_METHODS.has(method))) {
    wanted.external_email_enabled = true;
    // An address counts once its owner clicked or typed the code: nobody signs up as someone else.
    wanted.mailer_autoconfirm = false;
    if (Number(now.mailer_otp_length ?? 0) !== CODE_DIGITS) wanted.mailer_otp_length = CODE_DIGITS;
    if (!(Number(now.mailer_otp_exp) <= MAX_EMAIL_AGE_SECONDS)) {
      wanted.mailer_otp_exp = MAX_EMAIL_AGE_SECONDS;
    }
  }
  if (methods.includes('password') && !(Number(now.password_min_length) >= MIN_PASSWORD)) {
    wanted.password_min_length = MIN_PASSWORD;
  }
  return Object.fromEntries(Object.entries(wanted).filter(([name, value]) => now[name] !== value));
}

export function addressPatch(
  now: AuthConfig,
  before: readonly string[],
  addresses: readonly string[],
  live: string | null,
  appUrl: string,
): AuthConfig {
  const there = listOf(now.uri_allow_list);
  const next = [
    ...there.filter((entry) => !before.includes(entry) && !addresses.includes(entry)),
    ...addresses,
  ];
  const site = text(now.site_url).replace(/\/+$/, '');
  const ours = site === '' || site === appUrl || before.includes(site);
  return {
    ...(there.toSorted().join() === next.toSorted().join()
      ? {}
      : { uri_allow_list: next.join(',') }),
    // Where Supabase sends people without a better address. The owner's own choice stays.
    ...(live && site !== live && (ours || DEFAULT_SITE_URL_RE.test(site))
      ? { site_url: live }
      : {}),
  };
}

const METHOD_WORDS: Record<SignInMethod, string> = {
  'email-link': 'a link by email',
  'email-code': 'a code by email',
  password: 'a password',
  google: 'Google',
};

function summaryOf({ methods, newAccounts }: NewSignIn): string {
  const words = methods.map((method) => METHOD_WORDS[method]);
  const how = words.length === 1 ? words[0] : `${words.slice(0, -1).join(', ')} or ${words.at(-1)}`;
  return `Visitors sign in with ${how}${newAccounts === 'closed' ? '; only people you add get an account' : ''}`;
}

function googleStep(ref: string) {
  return {
    key: GOOGLE_STEP,
    title: 'Let visitors sign in with Google',
    // EB1.5 (2026-12-22): a new Google Cloud project shows "Get started" first, and until the app is published only
    // its test users can sign in.
    steps: [
      'Open Google Cloud’s sign-in settings (console.cloud.google.com/auth/overview) and choose or make a project. If it shows “Get started”, fill it in: your business’s name, your email, and “External” as the audience.',
      'Under “Audience”, click “Publish app”, so any Google account can sign in. Until then, only the test users listed there can.',
      'Under “Clients”, create a client of the type “Web application”.',
      'Under “Authorized redirect URIs”, add the address below.',
      'Copy the client ID and the client secret Google shows you.',
      'On Supabase, open Authentication, then Sign In / Providers, then Google: switch it on, paste both, and save.',
    ],
    values: [
      { label: 'Authorized redirect URI', value: `${supabaseOrigin(ref)}/auth/v1/callback` },
    ],
    url: supabaseDashboardUrl(ref, '/auth/providers?provider=Google'),
  };
}
