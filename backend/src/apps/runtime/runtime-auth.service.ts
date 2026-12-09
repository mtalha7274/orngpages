import { AnalyticsCollectorService } from '../../analytics/collector.service';
import { isCountedAgent } from '../../analytics/user-agent';
/* oxlint-disable no-await-in-loop -- Database transactions, dependent workflows and browser journeys require ordered operations. */
import { createHash, randomBytes } from 'node:crypto';
import { BadRequestException, ForbiddenException, Inject, Injectable } from '@nestjs/common';
import type { Request, Response } from 'express';
import type { AppUser } from '@repo/shared/app';
import { uuidv7 } from 'uuidv7';
import { AppConfigService } from '../../config/app-config.service';
import { StorageService } from '../../storage/storage.service';
import { AppDbService } from '../app-db.service';
import { AppAllowanceService, assertRoom, assertSignupRoom } from '../usage/app-allowance.service';
import { logAppEmail } from '../usage/app-email-log';
import type { MailTransport } from '../../mail/mail-transport';
import { MAIL_TRANSPORT } from '../../mail/mail.tokens';
import { stateDelete, stateGet, statePut } from './runtime-state';
import type { RuntimeSite } from './runtime-data.service';
import { removeVisitor } from './visitor-removal';
import { demoMember, type DemoMember } from '../seed/demo-member';
import { renderEmailLayout } from '../../mail/templates/base-layout';

export const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

const escapeHtml = (text: string) =>
  text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** The sign-in email an app's member gets, in the app's name: opening the link confirms the address is theirs. */
export function signInEmail(
  appName: string,
  url: string,
): { subject: string; text: string; html: string } {
  const name = escapeHtml(appName);
  return {
    subject: `Sign in to ${appName}`,
    text: `Sign in to ${appName}: ${url}\nThe link works once, for 15 minutes. If you didn't ask for it, ignore this email.`,
    // The app's own email (its name at the top, never ours), on the shared layout.
    html: renderEmailLayout({
      previewText: `Your sign-in link for ${name}.`,
      heading: 'Your sign-in link',
      paragraphs: ['Tap the button to sign in. It also confirms this email address is yours.'],
      cta: { label: `Sign in to ${name}`, url },
      showLink: true,
      footerNote: "The link works once, for 15 minutes. Didn't ask for it? Ignore this email.",
      brand: { name, ours: false },
      footer: { reason: '' },
    }).html,
  };
}
export function appCookie(req: Request): string {
  return req.protocol === 'https' ? '__Host-orng-app' : 'orng-app';
}
/** Sent by the kit on every request. The builder shows the preview in a frame on another site, where browsers keep
 * cookies away (Safari before 26.2 blocks them outright), so a cookie-only preview session never signed anyone in. */
export const SESSION_HEADER = 'x-orngpages-session';
const SESSION_RE = /^[0-9a-f]{64}$/;

/** The visitor's session token: the kit's header, the cookie, or (preview only, for EventSource and <img>, which
 * can't send headers) a `session` query parameter. */
export function sessionToken(site: Pick<RuntimeSite, 'env'>, req: Request): string | null {
  const header = req.headers[SESSION_HEADER];
  if (typeof header === 'string' && SESSION_RE.test(header)) return header;
  const cookie = req.headers.cookie
    ?.split(';')
    .map((s) => s.trim())
    .find((s) => s.startsWith(`${appCookie(req)}=`))
    ?.slice(appCookie(req).length + 1);
  if (cookie && SESSION_RE.test(cookie)) return cookie;
  const query = req.query?.session;
  return site.env === 'preview' && typeof query === 'string' && SESSION_RE.test(query)
    ? query
    : null;
}

/** Live sites: first-party, Lax. Preview: inside the builder's frame (a third-party context), so None + Partitioned
 * (CHIPS) on its own partition; `Secure` is required for both and browsers accept it on http://*.localhost too. */
function sessionCookie(site: Pick<RuntimeSite, 'env'>, req: Request) {
  const preview = site.env === 'preview';
  return {
    httpOnly: true,
    secure: preview || req.protocol === 'https',
    sameSite: preview ? ('none' as const) : ('lax' as const),
    ...(preview ? { partitioned: true } : {}),
    path: '/',
  };
}

@Injectable()
export class RuntimeAuthService {
  constructor(
    private readonly db: AppDbService,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
    private readonly allowances: AppAllowanceService,
    private readonly analytics: AnalyticsCollectorService,
  ) {}
  async user(site: RuntimeSite, req: Request): Promise<AppUser | null> {
    if (!site.definition.auth) return null;
    const token = sessionToken(site, req);
    if (!token) return null;
    return this.db.withAppScope(site.projectId, site.env, async (s) => {
      const session = await stateGet<{ userKey: string; host: string }>(
        s,
        'session',
        tokenHash(token),
      );
      const user =
        session && session.host === req.headers.host
          ? await stateGet<AppUser>(s, 'user', session.userKey)
          : null;
      return user && site.definition.auth!.roles.includes(user.role) ? user : null;
    });
  }
  async request(site: RuntimeSite, email: string, req: Request): Promise<void> {
    if (!site.definition.auth) throw new BadRequestException('Accounts are not configured');
    const userKey = tokenHash(email.toLowerCase());
    const token = randomBytes(32).toString('hex');
    const sender = await this.db.withAppScope(site.projectId, site.env, async (s) => {
      if (site.definition.auth!.signup === 'closed' && !(await stateGet(s, 'user', userKey)))
        return null;
      await statePut(
        s,
        'login',
        tokenHash(token),
        { email: email.toLowerCase(), userKey, host: req.headers.host },
        new Date(Date.now() + 15 * 60_000),
      );
      // The app role reads the project's name and, through migration 046's function, its owner's email only.
      const [project] = await s.manager.query<{ name: string; replyTo: string | null }[]>(
        `SELECT name, orngpages_app_reply_to() AS "replyTo" FROM projects WHERE id = $1`,
        // SHARED-DATA-PLAN SD3: signed with the name of the site the visitor is on (the same owner replies).
        [site.siteProjectId ?? site.projectId],
      );
      return { name: project?.name, replyTo: project?.replyTo ?? undefined };
    });
    if (!sender) return;
    const url = `${req.protocol}://${req.headers.host}/_api/v1/auth/verify?token=${token}`;
    // OFFER-PLAN OF3.10: sent as the app (its name, from the apps' sending address), with replies going to the owner,
    // like its order emails.
    await this.mail.send({
      to: email,
      fromName: sender.name,
      from: this.config.get('mail').APP_EMAIL_FROM,
      replyTo: sender.replyTo,
      ...signInEmail(sender.name ?? 'your account', url),
    });
    // OFFER-PLAN OF3.3: counted toward the owner's monthly app emails. Sign-in links never pause.
    await logAppEmail(this.db, site.projectId, site.env, 'sign_in');
  }
  /**
   * The preview's sign-in: no email, signed in at once. Preview users, records and files are the owner's test data
   * (never live), and the owner tests from the builder's frame, where an emailed link opens in another tab and its
   * session never reaches the frame. Live sites always email a link (`request`).
   */
  async previewSignIn(
    site: RuntimeSite,
    email: string,
    req: Request,
    res: Response,
  ): Promise<{ session: string; user: AppUser }> {
    if (site.env !== 'preview') throw new ForbiddenException();
    if (!site.definition.auth) throw new BadRequestException('Accounts are not configured');
    const auth = site.definition.auth;
    const userKey = tokenHash(email.toLowerCase());
    const session = randomBytes(32).toString('hex');
    // UP0.2: the preview's test accounts, all the owner's projects together, by their plan.
    const allowance = await this.allowances.allowance(site.projectId, 'preview');
    const user = await this.db.withAppScope(site.projectId, site.env, async (s) => {
      let existing = await stateGet<AppUser>(s, 'user', userKey);
      if (!existing) {
        // OFFER-PLAN OF4: the preview holds a few test accounts.
        await assertRoom(s, 'accounts', allowance);
        existing = { id: uuidv7(), email: email.toLowerCase(), role: auth.defaultRole };
        await statePut(s, 'user', userKey, existing);
      }
      await statePut(
        s,
        'session',
        tokenHash(session),
        { userKey, host: req.headers.host },
        new Date(Date.now() + 30 * 24 * 60 * 60_000),
      );
      return existing;
    });
    res.cookie(appCookie(req), session, {
      ...sessionCookie(site, req),
      maxAge: 30 * 24 * 60 * 60_000,
    });
    return { session, user };
  }

  /** J5: the preview's demo member, when the app's sample data made one (never on a live site). */
  async demoMember(site: RuntimeSite): Promise<DemoMember | null> {
    if (site.env !== 'preview' || !site.definition.auth) return null;
    return this.db.withAppScope(site.projectId, 'preview', (s) => demoMember(s));
  }

  /**
   * J5: signs the builder's preview in as the demo member, the `$me` of the sample data, so the owner sees the app the
   * way a member with likes, a match and a chat does. Preview only, like `previewSignIn`.
   */
  async demoSignIn(
    site: RuntimeSite,
    req: Request,
    res: Response,
  ): Promise<{ session: string; user: AppUser }> {
    if (site.env !== 'preview') throw new ForbiddenException();
    const session = randomBytes(32).toString('hex');
    const user = await this.db.withAppScope(site.projectId, 'preview', async (s) => {
      const member = await demoMember(s);
      const account = member ? await stateGet<AppUser>(s, 'user', member.userKey) : null;
      if (!member || !account || !site.definition.auth?.roles.includes(account.role)) return null;
      await statePut(
        s,
        'session',
        tokenHash(session),
        { userKey: member.userKey, host: req.headers.host },
        new Date(Date.now() + 30 * 24 * 60 * 60_000),
      );
      return account;
    });
    if (!user) throw new BadRequestException('This preview has no sample member');
    res.cookie(appCookie(req), session, {
      ...sessionCookie(site, req),
      maxAge: 30 * 24 * 60 * 60_000,
    });
    return { session, user };
  }

  async verify(site: RuntimeSite, token: string, req: Request, res: Response): Promise<void> {
    const session = randomBytes(32).toString('hex');
    const allowance = await this.allowances.allowance(site.projectId, site.env);
    let signedUp = false;
    await this.db.withAppScope(site.projectId, site.env, async (s) => {
      await s.manager.query(`SELECT pg_advisory_xact_lock(hashtextextended($1,0))`, [
        `${site.projectId}:${site.env}:login`,
      ]);
      const login = await stateGet<{ email: string; userKey: string; host: string }>(
        s,
        'login',
        tokenHash(token),
      );
      if (!login || login.host !== req.headers.host || !site.definition.auth)
        throw new ForbiddenException('Sign-in link expired or already used');
      let user = await stateGet<AppUser>(s, 'user', login.userKey);
      if (!user) {
        if (site.definition.auth.signup === 'closed')
          throw new ForbiddenException('Sign-up is closed');
        // OFFER-PLAN OF6.6: new accounts go past the live allowance (the owner is warned) and stop only at the safety
        // ceiling; the preview stops at its allowance. Existing ones keep signing in.
        await assertSignupRoom(s, allowance);
        user = { id: uuidv7(), email: login.email, role: site.definition.auth.defaultRole };
        await statePut(s, 'user', login.userKey, user);
        signedUp = true;
      }
      await stateDelete(s, 'login', tokenHash(token));
      await statePut(
        s,
        'session',
        tokenHash(session),
        { userKey: login.userKey, host: req.headers.host },
        new Date(Date.now() + 30 * 24 * 60 * 60_000),
      );
    });
    res.cookie(appCookie(req), session, {
      ...sessionCookie(site, req),
      maxAge: 30 * 24 * 60 * 60_000,
    });
    // ANALYTICS-SEO-PLAN AS2.6: a new account counts with its visit's source ("Unknown" when the sign-in link was
    // opened on another device).
    const ua = req.headers['user-agent'];
    if (signedUp && site.env === 'live' && isCountedAgent(ua)) {
      void this.analytics
        .action({ projectId: site.projectId, ip: req.ip ?? 'unknown', ua }, 'signup')
        .catch(() => undefined);
    }
  }
  async logout(site: RuntimeSite, req: Request, res: Response): Promise<void> {
    const token = sessionToken(site, req);
    if (token)
      await this.db.withAppScope(site.projectId, site.env, (s) =>
        stateDelete(s, 'session', tokenHash(token)),
      );
    res.clearCookie(appCookie(req), sessionCookie(site, req));
  }
  async deleteAccount(site: RuntimeSite, req: Request, res: Response): Promise<void> {
    const user = await this.user(site, req);
    if (!user) throw new ForbiddenException();
    await removeVisitor(this.db, this.storage, site.projectId, site.env, user);
    await this.logout(site, req, res);
  }
}
