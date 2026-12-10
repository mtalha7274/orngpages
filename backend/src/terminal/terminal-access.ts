import { createHmac, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, MoreThan, type Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { ProjectEntity, RefreshTokenEntity, UserEntity } from '../database/entities';

/** The cookie that carries a terminal's session, scoped to that project's terminal path. */
export const TERMINAL_COOKIE = 'orngpages_term';
const TICKET_AUDIENCE = 'orngpages-terminal-ticket';
const SESSION_AUDIENCE = 'orngpages-terminal';
/** A ticket only gets the iframe from the dashboard to the terminal: one use, within a minute. */
export const TICKET_TTL_SECONDS = 60;
/** The cookie's own limit; the owner's session (checked on every request) usually ends it first. */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

interface TerminalClaims {
  sub: string;
  /** The owner's sign-in session (refresh token family): signing out ends the terminal's access too. */
  sid: string;
  pid: string;
  jti?: string;
}

/** The path every terminal request for a project sits under (the API prefix included, as the browser sees it). */
export function terminalPath(projectId: string): string {
  return `/api/v1/projects/${projectId}/terminal`;
}

/**
 * OPEN-SOURCE-PLAN OS5.2: who may reach a project's terminal. The dashboard (signed in with its access token) asks
 * for a one-time ticket; the terminal's iframe trades it for an HttpOnly, SameSite=Strict cookie scoped to that
 * project's terminal path. Every proxied request and WebSocket upgrade checks the cookie again, against the database:
 * the owner's sign-in session must still be live (not signed out or revoked), the account not suspended, and the
 * project still theirs.
 */
@Injectable()
export class TerminalAccess {
  /** Redeemed tickets, until they'd have expired anyway. */
  private readonly used = new Map<string, number>();

  constructor(
    private readonly jwt: JwtService,
    private readonly config: AppConfigService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(RefreshTokenEntity)
    private readonly refreshTokens: Repository<RefreshTokenEntity>,
  ) {}

  /** Its own key, derived from the access-token secret: a terminal ticket or cookie never verifies as an access
   * token (whose check reads no audience), and an access token never as a terminal's. */
  private secret(): string {
    return createHmac('sha256', this.config.get('auth').JWT_ACCESS_SECRET)
      .update('orngpages-terminal')
      .digest('base64url');
  }

  issueTicket(owner: { userId: string; sid: string }, projectId: string): string {
    const claims: TerminalClaims = {
      sub: owner.userId,
      sid: owner.sid,
      pid: projectId,
      jti: randomUUID(),
    };
    return this.jwt.sign(claims, {
      secret: this.secret(),
      audience: TICKET_AUDIENCE,
      expiresIn: TICKET_TTL_SECONDS,
    });
  }

  /** The ticket's owner once it's checked, or null (bad, expired, used, another project's, or no longer allowed). */
  async redeemTicket(ticket: string, projectId: string): Promise<{ cookie: string } | null> {
    const claims = this.verifyJwt(ticket, TICKET_AUDIENCE);
    if (!claims?.jti || claims.pid !== projectId) return null;
    const now = Date.now();
    for (const [jti, until] of this.used) if (until < now) this.used.delete(jti);
    if (this.used.has(claims.jti)) return null;
    this.used.set(claims.jti, now + TICKET_TTL_SECONDS * 1000);
    if (!(await this.allowed(claims))) return null;
    const cookie = this.jwt.sign(
      { sub: claims.sub, sid: claims.sid, pid: claims.pid } satisfies TerminalClaims,
      { secret: this.secret(), audience: SESSION_AUDIENCE, expiresIn: SESSION_TTL_SECONDS },
    );
    return { cookie };
  }

  /** The owner behind a terminal cookie, checked now; null when it doesn't grant this project's terminal. */
  async verify(cookie: string | undefined, projectId: string): Promise<{ userId: string } | null> {
    if (!cookie) return null;
    const claims = this.verifyJwt(cookie, SESSION_AUDIENCE);
    if (!claims || claims.pid !== projectId) return null;
    return (await this.allowed(claims)) ? { userId: claims.sub } : null;
  }

  cookieOptions(projectId: string) {
    return {
      httpOnly: true,
      secure: this.config.get('auth').COOKIE_SECURE,
      sameSite: 'strict' as const,
      path: terminalPath(projectId),
      maxAge: SESSION_TTL_SECONDS * 1000,
    };
  }

  private verifyJwt(token: string, audience: string): TerminalClaims | null {
    try {
      const claims = this.jwt.verify<TerminalClaims>(token, { secret: this.secret(), audience });
      return typeof claims.sub === 'string' &&
        typeof claims.sid === 'string' &&
        typeof claims.pid === 'string'
        ? claims
        : null;
    } catch {
      return null;
    }
  }

  private async allowed(claims: TerminalClaims): Promise<boolean> {
    const [session, user, project] = await Promise.all([
      this.refreshTokens.count({
        where: {
          familyId: claims.sid,
          userId: claims.sub,
          revokedAt: IsNull(),
          expiresAt: MoreThan(new Date()),
          // Our team's "Open as user" sessions never get a shell.
          impersonationId: IsNull(),
        },
      }),
      this.users.findOne({
        where: { id: claims.sub },
        select: { id: true, product: true, suspendedAt: true },
      }),
      this.projects.findOne({
        where: { id: claims.pid, userId: claims.sub },
        select: { id: true },
      }),
    ]);
    return session > 0 && !!user && user.product === 'pages' && !user.suspendedAt && !!project;
  }
}
