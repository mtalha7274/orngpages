import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Job, Queue } from 'bullmq';
import { EntitlementModule } from '../../plans/entitlement.module';
import { AppDbModule } from '../../apps/app-db.module';
import { AssetsModule } from '../../assets/assets.module';
import { CodeModule } from '../../code/code.module';
import {
  AgentRunEntity,
  AssetEntity,
  CodeVersionEntity,
  GitHubInstallationEntity,
  GitHubUserTokenEntity,
  ProjectEntity,
  ProjectGitHubLinkEntity,
} from '../../database/entities';
import { NotificationsModule } from '../../notifications/notifications.module';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { RedisModule } from '../../redis/redis.module';
import { GitHubExportSource } from './export-source';
import {
  GITHUB_JOBS,
  type GitHubPushJob,
  GitHubQueueModule,
  type GitHubWebhookJob,
} from './github-queue';
import { GitHubSyncService } from './github-sync.service';
import { GitHubUserCache } from './github-user-cache';
import { GitHubLinkStates } from './link-states';
import { RepoImages } from './pull/bring-images';
import { GitHubPullService } from './pull/pull.service';

/** A few pushes at once; each project is kept to one at a time by its lock. */
@Processor(QUEUE_NAMES.github, { concurrency: 4 })
export class GitHubProcessor extends WorkerHost {
  private readonly logger = new Logger('github');

  constructor(private readonly sync: GitHubSyncService) {
    super();
  }

  async process(job: Job<GitHubPushJob | GitHubWebhookJob>): Promise<void> {
    if (job.name === GITHUB_JOBS.push) {
      const attempt = job.attemptsMade + 1;
      const finalAttempt = attempt >= (job.opts.attempts ?? 1);
      return this.sync.push((job.data as GitHubPushJob).projectId, finalAttempt, attempt);
    }
    if (job.name === GITHUB_JOBS.webhook)
      return this.sync.handleWebhook(job.data as GitHubWebhookJob);
    if (job.name === GITHUB_JOBS.resumeSweep) return this.sync.resumeSweep();
    this.logger.warn(`github.unknown_job ${job.name}`);
  }
}

/** CODE-EXPORT-PLAN CE5.4–CE5.10: the worker's half of GitHub sync (pushes, webhook events, resuming paused links). */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProjectGitHubLinkEntity,
      GitHubInstallationEntity,
      GitHubUserTokenEntity,
      ProjectEntity,
      CodeVersionEntity,
      AgentRunEntity,
      AssetEntity,
    ]),
    GitHubQueueModule,
    CodeModule,
    AppDbModule,
    AssetsModule,
    EntitlementModule,
    NotificationsModule,
    RedisModule,
  ],
  providers: [
    GitHubSyncService,
    GitHubExportSource,
    GitHubProcessor,
    GitHubLinkStates,
    GitHubUserCache,
    GitHubPullService,
    RepoImages,
  ],
})
export class GitHubProcessingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.github) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    // CE5.10: links paused by a lapsed plan resume within the hour after resubscribing.
    await this.queue.upsertJobScheduler(
      GITHUB_JOBS.resumeSweep,
      { pattern: '17 * * * *' },
      { name: GITHUB_JOBS.resumeSweep },
    );
  }
}
