import { createHash, timingSafeEqual } from 'node:crypto';
import {
  type AccountProduct,
  AUTH_ERROR_CODES,
  GOOGLE_SIGN_IN_ERRORS,
  PRODUCT_NAME,
} from '@repo/shared';
import { ForbiddenException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { DataSource, EntityManager } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';

/** One lock for "who becomes the owner", so two first sign-ups at the same moment can't both win. */
const OWNER_LOCK_KEY = 0x6f776e72; // "ownr"

export const SIGNUP_CLOSED_MESSAGE = `Sign-up is closed: this ${PRODUCT_NAME} already has its owner. Log in instead.`;

/** OS2.4: what the owner sees without the setup code, or with a wrong one. */
export const SETUP_CODE_MESSAGE =
  "That isn't this install's setup code. It's SETUP_CODE in self-hosting/.env on your server.";

/** A code as people retype it: no case, spaces or dashes (`ab12-cd34` = `AB12CD34`), hashed for the comparison. */
function codeDigest(code: string): Buffer {
  return createHash('sha256')
    .update(code.toLowerCase().replaceAll(/[^a-z0-9]/g, ''))
    .digest();
}

/** Compared in constant time. */
function sameCode(given: string, expected: string): boolean {
  return timingSafeEqual(codeDigest(given), codeDigest(expected));
}

function closed(): ForbiddenException {
  return new ForbiddenException({
    code: AUTH_ERROR_CODES.SIGNUP_CLOSED,
    message: SIGNUP_CLOSED_MESSAGE,
  });
}

/**
 * OPEN-SOURCE-PLAN OS1.1: with `SINGLE_OWNER`, an install has one account. The first sign-up (email or Google) makes
 * it, verified on the spot (no email needed: nobody else can sign up after it); every later one is refused. Without
 * `SINGLE_OWNER` sign-up is open and `create` just runs.
 */
@Injectable()
export class SignupGate {
  constructor(
    private readonly config: AppConfigService,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  get singleOwner(): boolean {
    return this.config.get('core').SINGLE_OWNER;
  }

  /** For the sign-up page (`GET /platform/status`). */
  async isOpen(): Promise<boolean> {
    return !this.singleOwner || !(await this.hasOwner(this.dataSource.manager));
  }

  /** OS2.4: whether an install that's still open asks for its setup code. */
  get setupCodeRequired(): boolean {
    return this.singleOwner && Boolean(this.config.get('core').SETUP_CODE);
  }

  /**
   * Refuses early, before the sign-up checks run, so a closed install answers the same for any email. While it's
   * open, the owner's sign-up must give the install's setup code when it has one (OS2.4); Google sign-up can't, so
   * it's refused until the owner exists.
   */
  async assertOpen(
    product: AccountProduct,
    { setupCode, via = 'email' }: { setupCode?: string; via?: 'email' | 'google' } = {},
  ): Promise<void> {
    if (!this.singleOwner) return;
    // OrngBot accounts belong to the hosted product only (OS0.5).
    if (product !== 'pages' || (await this.hasOwner(this.dataSource.manager))) {
      throw closed();
    }
    const expected = this.config.get('core').SETUP_CODE;
    if (expected && (via === 'google' || !setupCode || !sameCode(setupCode, expected))) {
      throw new ForbiddenException({
        code: AUTH_ERROR_CODES.SETUP_CODE_INVALID,
        message: via === 'google' ? GOOGLE_SIGN_IN_ERRORS.setup_code : SETUP_CODE_MESSAGE,
      });
    }
  }

  /**
   * Runs `create` (the account's insert) under the owner lock and checks again inside it. `owner` tells `create` to
   * mark the account verified. Without `SINGLE_OWNER`, `create` runs as it always did, outside any transaction.
   */
  async create<T>(
    product: AccountProduct,
    create: (manager: EntityManager, owner: boolean) => Promise<T>,
  ): Promise<T> {
    if (!this.singleOwner) {
      return create(this.dataSource.manager, false);
    }
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock($1)', [OWNER_LOCK_KEY]);
      if (product !== 'pages' || (await this.hasOwner(manager))) {
        throw closed();
      }
      return create(manager, true);
    });
  }

  private async hasOwner(manager: EntityManager): Promise<boolean> {
    const [row] = (await manager.query(
      `SELECT EXISTS (SELECT 1 FROM users WHERE product = 'pages') AS "exists"`,
    )) as { exists: boolean }[];
    return Boolean(row?.exists);
  }
}
