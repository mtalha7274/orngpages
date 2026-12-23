import type { SignInMethod } from '@repo/shared/backend';
import { Inject, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import type { Repository } from 'typeorm';
import { z } from 'zod';
import { AppDbService } from '../../apps/app-db.service';
import { logAppEmail } from '../../apps/usage/app-email-log';
import { AppConfigService } from '../../config/app-config.service';
import { ProjectBackendEntity, ProjectEntity } from '../../database/entities';
import { MAIL_TRANSPORT } from '../../mail/mail.tokens';
import type { MailTransport } from '../../mail/mail-transport';
import {
  visitorAuthEmail,
  type VisitorAuthEmailKind,
} from '../../mail/templates/visitor-auth-emails';
import { captureException } from '../../observability/sentry';
import { previewHostSuffix, previewIdLabel } from '../../preview/preview-token';
import { computeLiveUrl } from '../../projects/live-url';
import { REDIS_CLIENT } from '../../redis/redis.module';
import { emailLink, verifyUrl } from './email-link';
import { SupabaseChangesService } from './supabase-changes.service';
import { SupabaseEmailsService } from './supabase-emails.service';

const HashSchema = z.union([z.literal(''), z.string().regex(/^[\w-]{8,300}$/)]).default('');
const CodeSchema = z.union([z.literal(''), z.string().regex(/^\d{4,10}$/)]).default('');

/** What we read of Supabase's `send_email` hook. */
const EmailHookSchema = z.object({
  user: z.object({
    email: z.string().max(320).default(''),
    new_email: z.string().max(320).optional(),
  }),
  email_data: z.object({
    token: CodeSchema,
    token_hash: HashSchema,
    token_new: CodeSchema,
    token_hash_new: HashSchema,
    redirect_to: z.string().max(4_000).default(''),
    email_action_type: z.string().max(60),
    old_email: z.string().max(320).optional(),
  }),
});
type EmailHook = z.infer<typeof EmailHookSchema>;

/** Supabase shows a refusal's message to the app; an empty object is "sent". */
export type EmailHookAnswer =
  Record<string, never> | { error: { http_code: number; message: string } };

const refuse = (code: number, message: string): EmailHookAnswer => ({
  error: { http_code: code, message },
});

/** Supabase gives up on the call after five seconds. */
const SEND_WAIT_MS = 4_000;
const HANDLED_SECONDS = 15 * 60;
const LIMITS = [
  { per: 'address', most: 6, seconds: 15 * 60 },
  { per: 'address', most: 30, seconds: 24 * 60 * 60 },
  { per: 'project', most: 200, seconds: 60 * 60 },
] as const;
/** Trying an app out takes a few. Nobody mails strangers from one that was never published. */
const UNPUBLISHED_PER_HOUR = 20;

const KINDS: Record<string, VisitorAuthEmailKind> = {
  magiclink: 'sign-in',
  email: 'sign-in',
  signup: 'confirm',
  invite: 'invite',
  recovery: 'recovery',
  reauthentication: 'code',
  password_changed_notification: 'password-changed',
  email_changed_notification: 'email-changed',
};
const NOTICES: ReadonlySet<VisitorAuthEmailKind> = new Set(['password-changed', 'email-changed']);

interface Mail {
  to: string;
  kind: VisitorAuthEmailKind;
  hash: string;
  code: string;
}

type HookRow = Pick<ProjectBackendEntity, 'id' | 'ref' | 'projectId'>;

/**
 * EXTERNAL-BACKEND-PLAN EB6.3: Supabase asks us to send one of an app's sign-in emails. Answered in the same request,
 * nothing queued: the visitor is looking at "check your email".
 */
@Injectable()
export class SupabaseEmailHookService {
  private readonly logger = new Logger('supabase');

  constructor(
    private readonly emails: SupabaseEmailsService,
    private readonly changes: SupabaseChangesService,
    private readonly appDb: AppDbService,
    private readonly config: AppConfigService,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
  ) {}

  async accept(
    backendId: string,
    request: { id: string; timestamp: string; signature: string; rawBody: Buffer | undefined },
  ): Promise<EmailHookAnswer> {
    const { rawBody } = request;
    // Before the database: a stranger costs one hash.
    if (!rawBody || !this.emails.verify(backendId, { ...request, rawBody })) {
      throw new UnauthorizedException();
    }
    const backend = await this.backends.findOne({ where: { id: backendId } });
    if (!backend) throw new UnauthorizedException();
    let hook: EmailHook;
    try {
      hook = EmailHookSchema.parse(JSON.parse(rawBody.toString('utf8')));
    } catch {
      this.logger.warn(`supabase.email_hook_unreadable backendId=${backendId}`);
      return refuse(400, 'This email couldn’t be sent.');
    }
    const mails = mailsOf(hook);
    // A kind we don't know (a new notice): nothing to send, and sign-in goes on.
    if (mails.length === 0) return {};

    // The same id is the same email. Supabase itself doesn't call again: it gives up after 5 seconds, and it retries
    // only a real 429 or 503, with a new id each time (EB1.4, 2026-12-22). We answer refusals inside a 200.
    const handled = `supabase:email:${backendId}:${request.id.slice(0, 100)}`;
    if ((await this.redis.set(handled, '1', 'EX', HANDLED_SECONDS, 'NX')) !== 'OK') return {};
    const answer = await this.send(backend, hook, mails);
    if ('error' in answer) await this.redis.del(handled);
    return answer;
  }

  private async send(backend: HookRow, hook: EmailHook, mails: Mail[]): Promise<EmailHookAnswer> {
    const found = await this.appOf(backend, hook.email_data.redirect_to);
    if (!found) return refuse(403, 'This app can’t send emails.');
    const { project, env, ownerEmail, site } = found;
    if (!(await this.hasRoom(project, mails))) {
      this.logger.warn(`supabase.email_limit projectId=${project.id}`);
      return refuse(429, 'Too many emails were asked for. Try again in a while.');
    }
    const [last] = await this.changes.lastApplied(project.id, backend.ref, 'sign_in', ['sign_in']);
    const methods = (last?.payload as { methods?: SignInMethod[] } | undefined)?.methods ?? null;
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        Promise.all(
          mails.map((mail) =>
            this.mail.send({
              to: mail.to,
              fromName: project.name,
              from: this.config.get('mail').APP_EMAIL_FROM,
              // EB6.13: only the notices ask for an answer. On a link or a code, an answer going to somebody's
              // personal address is what phishing looks like, to a spam filter.
              ...(NOTICES.has(mail.kind) ? { replyTo: ownerEmail } : {}),
              ...visitorAuthEmail({
                kind: mail.kind,
                appName: project.name,
                host: site ? new URL(site).host : null,
                ...ways(mail, methods, backend.ref, hook, site),
              }),
            }),
          ),
        ),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('The mail service was too slow.')),
            SEND_WAIT_MS,
          );
        }),
      ]);
    } catch (error) {
      // The mail service's own words can hold the visitor's address.
      const words = String(error).replaceAll(/[^\s"'<>]+@[^\s"'<>]+/g, '[email]');
      this.logger.warn(`supabase.email_failed projectId=${project.id} ${words}`);
      captureException(new Error(`A visitor's sign-in email wasn't sent: ${words}`));
      return refuse(503, 'The email couldn’t be sent. Try again in a minute.');
    } finally {
      clearTimeout(timer);
    }
    // OFFER-PLAN OF3.3: counted toward the owner's monthly app emails, like the built-in sign-in's.
    await Promise.all(mails.map(() => logAppEmail(this.appDb, project.id, env, 'sign_in')));
    return {};
  }

  /**
   * The app the visitor is on: the one whose address they go back to, of the projects on the same Supabase project. None for an app that is deleted or taken down, or whose owner is suspended.
   */
  private async appOf(backend: HookRow, redirectTo: string) {
    const rows = await this.projects
      .createQueryBuilder('project')
      .innerJoinAndSelect('project.user', 'owner')
      .innerJoin(ProjectBackendEntity, 'backend', 'backend."projectId" = project.id')
      .where('backend.ref = :ref', { ref: backend.ref })
      .andWhere('owner."suspendedAt" IS NULL')
      .orderBy('project.createdAt', 'ASC')
      .getMany();
    const usable = rows.filter((project) => project.unpublishReason !== 'TAKEDOWN');
    const host = URL.canParse(redirectTo) ? new URL(redirectTo).hostname : '';
    const suffix = previewHostSuffix(this.config);
    const isPreviewOf = (project: ProjectEntity) =>
      host.endsWith(suffix) && host.startsWith(previewIdLabel(project.id));
    const isLiveOf = (project: ProjectEntity) => {
      const live = computeLiveUrl(project, this.config.get('core'));
      return live !== null && new URL(live).hostname === host;
    };
    const project =
      usable.find((row) => isPreviewOf(row) || isLiveOf(row)) ??
      usable.find((row) => row.id === backend.projectId);
    if (!project) return null;
    const preview = isPreviewOf(project);
    return {
      project,
      env: preview ? ('preview' as const) : ('live' as const),
      ownerEmail: project.user.email,
      /** The visitor's site, when we serve it: the links open it first. */
      site: preview || isLiveOf(project) ? new URL(redirectTo).origin : null,
    };
  }

  /** Counted before sending, so many at once can't slip through together. */
  private async hasRoom({ id, status }: ProjectEntity, mails: Mail[]): Promise<boolean> {
    const keys = mails.flatMap(({ to }) =>
      LIMITS.map((limit) => ({
        limit,
        key: `supabase:emails:${limit.seconds}:${id}${limit.per === 'address' ? `:${to.toLowerCase()}` : ''}`,
      })),
    );
    const counts = await Promise.all(
      keys.map(async ({ key, limit }) => {
        const count = await this.redis.incr(key);
        if (count === 1) await this.redis.expire(key, limit.seconds);
        const most =
          limit.per === 'project' && status !== 'PUBLISHED' ? UNPUBLISHED_PER_HOUR : limit.most;
        return count <= most;
      }),
    );
    return counts.every(Boolean);
  }
}

/** Who gets which token. Supabase's names for a change of address are swapped on purpose (its docs say so). */
export function mailsOf({ user, email_data: data }: EmailHook): Mail[] {
  if (data.email_action_type === 'email_change') {
    const both = data.token_hash !== '' && data.token_hash_new !== '';
    const fresh = user.new_email ?? '';
    return [
      ...(both
        ? [
            {
              to: user.email,
              kind: 'old-email' as const,
              hash: data.token_hash_new,
              code: data.token,
            },
          ]
        : []),
      {
        to: fresh,
        kind: 'new-email' as const,
        hash: data.token_hash || data.token_hash_new,
        code: data.token_new || data.token,
      },
    ].filter((mail) => mail.to !== '');
  }
  const kind = KINDS[data.email_action_type];
  if (!kind) return [];
  const to = kind === 'email-changed' ? (data.old_email ?? '') : user.email;
  if (to === '') return [];
  return NOTICES.has(kind)
    ? [{ to, kind, hash: '', code: '' }]
    : [{ to, kind, hash: data.token_hash, code: data.token }];
}

/** A link, a code or both: what the app asks its visitors for. */
export function ways(
  { kind, hash, code }: Mail,
  methods: SignInMethod[] | null,
  ref: string,
  { email_data: data }: EmailHook,
  site: string | null = null,
): { url: string | null; code: string | null } {
  if (kind === 'code') return { url: null, code };
  const signingIn = kind === 'sign-in' || kind === 'confirm';
  const byCode = signingIn && (methods?.includes('email-code') ?? true);
  // Only a code: the app has a field for it, and a link would open a page nobody waits on.
  const byLink =
    !byCode ||
    methods === null ||
    methods.some((method) => method === 'email-link' || method === 'password');
  const token = { token: hash, type: data.email_action_type };
  const url = site
    ? emailLink(site, token, data.redirect_to)
    : verifyUrl(ref, token, data.redirect_to);
  const link = hash && byLink ? url : null;
  return { url: link, code: code && (byCode || !link) ? code : null };
}
