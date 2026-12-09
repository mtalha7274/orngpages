import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../../auth/auth.module';
import { EntitlementModule } from '../../plans/entitlement.module';
import {
  CodeVersionEntity,
  GitHubInstallationEntity,
  GitHubUserTokenEntity,
  ProjectEntity,
  ProjectGitHubLinkEntity,
} from '../../database/entities';
import { NotificationsModule } from '../../notifications/notifications.module';
import { RedisModule } from '../../redis/redis.module';
import {
  AccountDeletionHooks,
  AccountDeletionHooksModule,
} from '../../users/account-deletion-hooks';
import { GitHubIntegrationController, ProjectGitHubController } from './github.controller';
import { GitHubQueueModule } from './github-queue';
import { GitHubService } from './github.service';
import { GitHubStateStore, GitHubTokensService } from './github-tokens.service';
import { GitHubUserCache } from './github-user-cache';
import { GitHubLinkStates } from './link-states';
import { GitHubWebhookService } from './webhook';

/**
 * CODE-EXPORT-PLAN CE5: GitHub sync, the api's half (connect, pick or create a repo, the card, the webhook). Pushes
 * and webhook events run in the worker (`GitHubProcessingModule`). Off until the GitHub App's env is set.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      GitHubInstallationEntity,
      GitHubUserTokenEntity,
      ProjectGitHubLinkEntity,
      ProjectEntity,
      CodeVersionEntity,
    ]),
    AuthModule,
    EntitlementModule,
    RedisModule,
    GitHubQueueModule,
    AccountDeletionHooksModule,
    NotificationsModule,
  ],
  controllers: [ProjectGitHubController, GitHubIntegrationController],
  providers: [
    GitHubService,
    GitHubTokensService,
    GitHubStateStore,
    GitHubWebhookService,
    GitHubLinkStates,
    GitHubUserCache,
  ],
})
export class GitHubModule implements OnModuleInit {
  constructor(
    private readonly hooks: AccountDeletionHooks,
    private readonly github: GitHubService,
  ) {}

  onModuleInit(): void {
    // CE5.10: a deleted account's GitHub grant is revoked (its rows go with the account).
    this.hooks.register((userId) => this.github.revokeForAccount(userId));
  }
}
