import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, Module, type OnModuleInit } from '@nestjs/common';
import { InjectRepository, TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { type FindOptionsWhere, In, type Repository } from 'typeorm';
import { CodeModule } from '../../code/code.module';
import { CodeSavedHooks } from '../../code/code-saved-hooks';
import { ProjectGitHubLinkEntity } from '../../database/entities';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { GitHubAppService } from './github-app.service';
import { HELD_CODES } from './held-codes';

export const GITHUB_JOBS = {
  push: 'github-push',
  webhook: 'github-webhook',
  resumeSweep: 'github-resume-sweep',
} as const;

export interface GitHubPushJob {
  projectId: string;
}

/** The fields of a webhook delivery the handler needs (never the whole payload, CE5.7). */
export interface GitHubWebhookJob {
  event: string;
  action: string | null;
  installationId: number | null;
  account: { login: string; type: 'User' | 'Organization' } | null;
  /** GitHub user ids of whoever asked for and approved the install (`installation.created`). */
  userIds: number[];
  /** `installation_repositories`: the repos added or removed (by `action`). */
  repositories: number[];
  repo: { id: number; fullName: string; private: boolean } | null;
  /** GC11.1, `push`: the branch and its new commit; null for tags, deleted branches and other events. */
  push: { branch: string; sha: string } | null;
}

/** CE5.6: a 30 s pause after a save, so an agent run of 20 edits makes one commit. */
export const PUSH_DELAY_MS = 30_000;

export function pushDedupId(projectId: string): string {
  return `github:${projectId}`;
}

/** CE5.6: queues pushes, one per project at a time, and tells whether one is waiting. */
@Injectable()
export class GitHubQueue {
  constructor(@InjectQueue(QUEUE_NAMES.github) private readonly queue: Queue) {}

  /** `now`: Push now, a new link or a resumed one (an already delayed push is brought forward). */
  async push(projectId: string, options: { now?: boolean } = {}): Promise<void> {
    const id = pushDedupId(projectId);
    await this.queue.add(GITHUB_JOBS.push, { projectId } satisfies GitHubPushJob, {
      deduplication: { id },
      delay: options.now ? 0 : PUSH_DELAY_MS,
      attempts: 8,
      backoff: { type: 'exponential', delay: 15_000 },
      removeOnComplete: true,
      removeOnFail: { age: 7 * 24 * 60 * 60 },
    });
    if (options.now) {
      const jobId = await this.queue.getDeduplicationJobId(id);
      const job = jobId ? await this.queue.getJob(jobId) : null;
      if (job && (await job.isDelayed())) await job.promote();
    }
  }

  /**
   * CE5.6 (review, lost update): while a push runs, BullMQ drops adds with the same id. After a push the job asks
   * for another when the head moved; the dedup key is released first, and the per-project lock keeps them apart.
   */
  async pushAgain(projectId: string): Promise<void> {
    await this.queue.removeDeduplicationKey(pushDedupId(projectId));
    await this.push(projectId);
  }

  /** True while a push is queued or running. */
  async pending(projectId: string): Promise<boolean> {
    return Boolean(await this.queue.getDeduplicationJobId(pushDedupId(projectId)));
  }

  async webhook(job: GitHubWebhookJob, deliveryId: string): Promise<void> {
    await this.queue.add(GITHUB_JOBS.webhook, job, {
      jobId: `github-webhook-${deliveryId}`,
      removeOnComplete: true,
    });
  }
}

/**
 * CE5.6: listens for saved code (agent, owner, undo, template, migration) and queues a push for linked projects.
 * Imported by the api and the worker (the agent saves in the worker), with one registration of the queue.
 */
@Module({
  imports: [
    BullModule.registerQueue({ name: QUEUE_NAMES.github }),
    TypeOrmModule.forFeature([ProjectGitHubLinkEntity]),
    CodeModule,
  ],
  providers: [GitHubQueue, GitHubAppService],
  exports: [GitHubQueue, GitHubAppService, BullModule],
})
export class GitHubQueueModule implements OnModuleInit {
  private readonly logger = new Logger('github');

  constructor(
    private readonly hooks: CodeSavedHooks,
    private readonly queue: GitHubQueue,
    private readonly app: GitHubAppService,
    @InjectRepository(ProjectGitHubLinkEntity)
    private readonly links: Repository<ProjectGitHubLinkEntity>,
  ) {}

  onModuleInit(): void {
    this.hooks.register(async ({ projectId }) => {
      if (!this.app.available) return;
      const waiting: FindOptionsWhere<ProjectGitHubLinkEntity>[] = [
        { projectId, status: 'active' },
        // CE1.19, GC11: one waiting for the owner looks again after a save; the cause may be gone.
        { projectId, status: 'error', errorCode: In([...HELD_CODES]) },
      ];
      const linked = await this.links.exists({ where: waiting });
      if (!linked) return;
      await this.queue.push(projectId);
      this.logger.debug(`github.push_queued projectId=${projectId}`);
    });
  }
}
