import { timingSafeEqual } from 'node:crypto';
import type { AdminMe } from '@repo/shared/admin';
import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { normalizeEmail } from '@repo/shared';
import { PasswordService } from '../auth/password.service';
import { AppConfigService } from '../config/app-config.service';
import { UserEntity } from '../database/entities';

export const ADMIN_COOKIE_NAME = 'admin_session';
const ADMIN_AUDIENCE = 'admin';
/** A dummy hash so a wrong email takes as long as a wrong password. */
const DUMMY_HASH =
  '$argon2id$v=19$m=19456,t=2,p=1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

interface AdminClaims {
  sub: 'admin';
  email: string;
  exp: number;
}

function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a.toLowerCase());
  const right = Buffer.from(b.toLowerCase());
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * ADMIN-PLAN A1.2: the team's one fixed login (`ADMIN_EMAIL` + `ADMIN_PASSWORD_HASH`) and its session, a JWT in
 * the httpOnly `admin_session` cookie signed with its own secret, so an owner's token can never pass for it.
 */
@Injectable()
export class AdminSessionService {
  constructor(
    private readonly jwt: JwtService,
    private readonly passwords: PasswordService,
    private readonly config: AppConfigService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
  ) {}

  /** The admin API is off (404) until the session secret is set, and the team's login too unless the install is
   * single-owner (OS1.1: the owner signs in with their own account). */
  settings(): { secret: string; hours: number } {
    const { ADMIN_EMAIL, ADMIN_PASSWORD_HASH, ADMIN_JWT_SECRET, ADMIN_SESSION_HOURS } =
      this.config.get('admin');
    const singleOwner = this.config.get('core').SINGLE_OWNER;
    if (!ADMIN_JWT_SECRET || (!singleOwner && (!ADMIN_EMAIL || !ADMIN_PASSWORD_HASH))) {
      throw new NotFoundException();
    }
    return { secret: ADMIN_JWT_SECRET, hours: ADMIN_SESSION_HOURS };
  }

  /** The email and password hash a sign-in is checked against: the team's fixed login, or, single-owner (OS1.1),
   * the owner's verified account (null for a wrong email or an account with only Google). */
  private async loginFor(email: string): Promise<{ email: string; passwordHash: string } | null> {
    if (!this.config.get('core').SINGLE_OWNER) {
      const { ADMIN_EMAIL, ADMIN_PASSWORD_HASH } = this.config.get('admin');
      return ADMIN_EMAIL && ADMIN_PASSWORD_HASH && sameText(email, ADMIN_EMAIL)
        ? { email: ADMIN_EMAIL, passwordHash: ADMIN_PASSWORD_HASH }
        : null;
    }
    const owner = await this.users.findOne({
      where: { emailNormalized: normalizeEmail(email), product: 'pages' },
    });
    return owner?.passwordHash && owner.emailVerifiedAt && !owner.suspendedAt
      ? { email: owner.email, passwordHash: owner.passwordHash }
      : null;
  }

  async login(email: string, password: string): Promise<{ token: string; me: AdminMe }> {
    const settings = this.settings();
    const login = await this.loginFor(email);
    const passwordMatches = await this.passwords
      .verify(login?.passwordHash ?? DUMMY_HASH, password)
      .catch(() => false);
    if (!login || !passwordMatches) {
      throw new UnauthorizedException({
        code: 'INVALID_CREDENTIALS',
        message: 'Incorrect email or password.',
      });
    }
    const token = this.jwt.sign(
      { sub: 'admin', email: login.email },
      { secret: settings.secret, audience: ADMIN_AUDIENCE, expiresIn: settings.hours * 3600 },
    );
    return { token, me: this.meFrom(this.verify(token)) };
  }

  /** Throws 401 for a missing, forged or expired session. */
  verify(token: string | undefined): AdminClaims {
    const settings = this.settings();
    if (!token) {
      throw new UnauthorizedException({
        code: 'ADMIN_SIGNED_OUT',
        message: 'Sign in to continue.',
      });
    }
    try {
      return this.jwt.verify<AdminClaims>(token, {
        secret: settings.secret,
        audience: ADMIN_AUDIENCE,
      });
    } catch {
      throw new UnauthorizedException({
        code: 'ADMIN_SIGNED_OUT',
        message: 'Your admin session has ended. Sign in again.',
      });
    }
  }

  meFrom(claims: AdminClaims): AdminMe {
    return { email: claims.email, expiresAt: new Date(claims.exp * 1000).toISOString() };
  }

  cookieOptions(): {
    httpOnly: true;
    secure: boolean;
    sameSite: 'strict';
    path: string;
    maxAge: number;
  } {
    return {
      httpOnly: true,
      secure: this.config.get('auth').COOKIE_SECURE,
      sameSite: 'strict',
      path: '/api/v1/admin',
      maxAge: this.config.get('admin').ADMIN_SESSION_HOURS * 3600 * 1000,
    };
  }
}
