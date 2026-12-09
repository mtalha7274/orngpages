import { Global, Injectable, Logger, Module } from '@nestjs/common';

type Listener = (userId: string) => Promise<void> | void;

/**
 * DATA-DELETION: one place to hear that an account is about to be deleted (by its owner or an admin), while its rows
 * still exist, so features with something outside our database to clean up plug in without touching the delete
 * (CODE-EXPORT-PLAN CE5.10: GitHub revokes the user's grant). A failing listener is logged and never stops the delete.
 */
@Injectable()
export class AccountDeletionHooks {
  private readonly logger = new Logger(AccountDeletionHooks.name);
  private readonly listeners: Listener[] = [];

  register(listener: Listener): void {
    this.listeners.push(listener);
  }

  async emit(userId: string): Promise<void> {
    for (const listener of this.listeners) {
      try {
        // eslint-disable-next-line no-await-in-loop -- few listeners
        await listener(userId);
      } catch (error) {
        this.logger.warn(`account.deletion listener failed userId=${userId}: ${String(error)}`);
      }
    }
  }
}

/** Global, so `ProjectLifecycleService` sees the same registry wherever it's provided (the api imports it once). */
@Global()
@Module({ providers: [AccountDeletionHooks], exports: [AccountDeletionHooks] })
export class AccountDeletionHooksModule {}
