import { ASSISTANT_PRODUCT_NAME, PRODUCT_NAME } from '@repo/shared';
import type { DeleteAccountBody, SignInMethods, UpdateProfileRequest } from '@repo/shared';
import type Redis from 'ioredis';
import { googleReauthKey } from '../auth/google/google-auth.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { ForbiddenException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { PasswordService } from '../auth/password.service';
import { AuthService } from '../auth/auth.service';
import { UserEntity, UserIdentityEntity } from '../database/entities';
import type { MailTransport } from '../mail/mail-transport';
import { MAIL_TRANSPORT } from '../mail/mail.tokens';
import { sendMailSafely } from '../mail/send-safely';
import { accountDeletedTemplate, passwordChangedTemplate } from '../mail/templates/auth-emails';
import { ProjectLifecycleService } from '../publishing/project-lifecycle.service';
import { AccountDeletionHooks } from '../edition/ports';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @InjectRepository(UserIdentityEntity)
    private readonly identities: Repository<UserIdentityEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    @Inject(MAIL_TRANSPORT) private readonly mail: MailTransport,
    private readonly passwords: PasswordService,
    private readonly auth: AuthService,
    private readonly deletionHooks: AccountDeletionHooks,
    private readonly lifecycle: ProjectLifecycleService,
  ) {}

  async get(userId: string): Promise<UserEntity> {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) {
      throw new NotFoundException();
    }
    return user;
  }

  /** AS8.5: how this account signs in. */
  async signInMethods(userId: string): Promise<SignInMethods> {
    const user = await this.get(userId);
    const google = await this.identities.findOne({ where: { userId, provider: 'google' } });
    return {
      password: user.passwordHash !== null,
      google: google ? { email: google.email } : null,
    };
  }

  /** AS8.5: only while the account still has a password, so it can always sign in. */
  async disconnectGoogle(userId: string): Promise<void> {
    const user = await this.get(userId);
    if (!user.passwordHash) {
      throw new ForbiddenException({
        code: 'NO_PASSWORD',
        message: 'Set a password first, so you can still sign in without Google.',
      });
    }
    await this.identities.delete({ userId, provider: 'google' });
  }

  async updateProfile(userId: string, input: UpdateProfileRequest): Promise<UserEntity> {
    await this.users.update(userId, { name: input.name });
    return this.get(userId);
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
  ): Promise<void> {
    const user = await this.get(userId);
    if (!user.passwordHash) {
      // AS8.6: a Google-only account has no current password; it sets one through the reset email.
      throw new ForbiddenException({
        code: 'NO_PASSWORD',
        message: 'You sign in with Google. Set a password with the link we can email you.',
      });
    }
    if (!(await this.passwords.verify(user.passwordHash, currentPassword))) {
      throw new ForbiddenException({
        code: 'INCORRECT_PASSWORD',
        message: "That's not your current password.",
      });
    }
    await this.users.update(userId, { passwordHash: await this.passwords.hash(newPassword) });
    await this.auth.logoutAll(userId);
    const rendered = passwordChangedTemplate(user.product);
    await sendMailSafely(this.mail, {
      to: user.email,
      subject: 'Your password was changed',
      ...rendered,
    });
  }

  /**
   * `DELETE /me`: cancels any subscription, takes every site offline (unpublished, custom domains released, AI
   * work stopped, host and CDN caches cleared) and queues the removal of every site's stored files, live and
   * already deleted (DATA-DELETION X1.1). Then the user row goes, cascading to everything it owns. The file
   * purge waits until the rows are gone, so a failed delete never loses a live account's files.
   * ORNGBOT-AUTH-PLAN BS3.6, BS0.4: it deletes this account only. An OrngBot account takes its bots (files purged),
   * keys, OrngBot plan and wallet with it; an OrngPages account with the same email is a different row, untouched.
   */
  async deleteAccount(userId: string, confirmation: DeleteAccountBody): Promise<void> {
    const user = await this.get(userId);
    if (confirmation.password !== undefined) {
      if (
        !user.passwordHash ||
        !(await this.passwords.verify(user.passwordHash, confirmation.password))
      ) {
        throw new ForbiddenException({
          code: 'INCORRECT_PASSWORD',
          message: "That's not your password.",
        });
      }
    } else if ((await this.redis.del(googleReauthKey(userId))) === 0) {
      // AS8.5: an account without a password confirms with a Google sign-in from the last 10 minutes.
      throw new ForbiddenException({
        code: 'REAUTH_REQUIRED',
        message: 'Sign in with Google again to confirm.',
      });
    }
    // OS1.3: the hosted product's own clean-up (subscription, bots' files), around the account's deletion.
    const afterDelete = await this.deletionHooks.prepare(userId);
    // Only an OrngPages account has sites.
    if (user.product === 'pages') await this.lifecycle.retireAccountSites(userId);
    await this.users.delete(userId); // cascades to every owned row (B2.1.2's onDelete rules).
    await afterDelete();
    await sendMailSafely(this.mail, {
      to: user.email,
      subject: `Your ${user.product === 'bot' ? ASSISTANT_PRODUCT_NAME : PRODUCT_NAME} account was deleted`,
      ...accountDeletedTemplate(user.product),
    });
  }
}
