import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import type { Job, Queue } from 'bullmq';
import { AppConfigService } from '../config/app-config.service';
import { captureException } from '../observability/sentry';
import { INDEXNOW_JOB, type IndexNowJob, submitIndexNow } from '../seo/indexnow';
import { QUEUE_NAMES } from '../queue/queue-names';
import { DeploymentsService } from './deployments.service';
import {
  PROJECT_PURGE_JOB,
  PROJECT_STORAGE_PURGE_JOB,
  PROJECT_THUMBNAIL_JOB,
  queueSiteRerender,
  SITE_ADDRESS_SWEEP_JOB,
  SITE_RERENDER_JOB,
} from './project-jobs';
import { ProjectLifecycleService, type StoragePurgeJob } from './project-lifecycle.service';
import {
  TEMPLATE_THUMBNAIL_JOB,
  TemplateThumbnailsService,
} from '../templates/template-thumbnails.service';

/** Consumes the `publishing` queue (B10.2.2, B10.2.6). Registered only in `PublishProcessingModule` — never
 * in the api process. Concurrency comes from `PUBLISH_WORKER_CONCURRENCY`. */
@Processor(QUEUE_NAMES.publishing)
export class PublishProcessor extends WorkerHost implements OnApplicationBootstrap {
  private readonly logger = new Logger(PublishProcessor.name);

  constructor(
    private readonly deployments: DeploymentsService,
    private readonly lifecycle: ProjectLifecycleService,
    private readonly templateThumbnails: TemplateThumbnailsService,
    private readonly config: AppConfigService,
    @InjectQueue(QUEUE_NAMES.publishing) private readonly queue: Queue,
  ) {
    super();
  }

  onApplicationBootstrap(): void {
    this.worker.concurrency = this.config.get('hosting').PUBLISH_WORKER_CONCURRENCY;
  }

  async process(job: Job): Promise<void> {
    if (job.name === 'publish') {
      const { deploymentId } = job.data as { deploymentId: string };
      await this.deployments.runPublishJob(deploymentId);
      return;
    }
    if (job.name === SITE_RERENDER_JOB) {
      const { projectId, force } = job.data as { projectId: string; force?: boolean };
      let outcome: Awaited<ReturnType<DeploymentsService['rerenderLive']>>;
      try {
        outcome = await this.deployments.rerenderLive(projectId, { force });
      } catch (error) {
        // The old files stay live. Searchable in the logs (AS1.1.5: sites whose code no longer builds).
        this.logger.warn(
          `site_rerender.failed project=${projectId} attempt=${job.attemptsMade + 1} error=${error instanceof Error ? error.message.slice(0, 300) : String(error)}`,
        );
        throw error;
      }
      if (outcome !== 'done') {
        // A publish holds the site (it may already name the new address), or the address changed again meanwhile.
        this.logger.log(`site_rerender.${outcome} project=${projectId}`);
        await queueSiteRerender(this.queue, projectId, { followup: true });
      }
      return;
    }
    if (job.name === SITE_ADDRESS_SWEEP_JOB) {
      const stale = await this.deployments.staleAddressProjectIds();
      for (const projectId of stale) {
        // eslint-disable-next-line no-await-in-loop
        await queueSiteRerender(this.queue, projectId, { sweep: true });
      }
      this.logger.log(`site_rerender.sweep queued=${stale.length}`);
      return;
    }
    if (job.name === INDEXNOW_JOB) {
      const key = this.config.get('cdn').INDEXNOW_KEY;
      if (key) {
        // Best effort: Bing and the others also read the sitemap; a failure is retried once, then dropped.
        await submitIndexNow(key, job.data as IndexNowJob);
      }
      return;
    }
    if (job.name === 'cdn-purge') {
      const { hosts, paths } = job.data as { hosts: string[]; paths: string[] };
      await this.deployments.runPurgeJob(hosts, paths);
      return;
    }
    if (job.name === PROJECT_THUMBNAIL_JOB) {
      await this.lifecycle.captureThumbnail((job.data as { projectId: string }).projectId);
      return;
    }
    if (job.name === TEMPLATE_THUMBNAIL_JOB) {
      await this.templateThumbnails.capture((job.data as { templateId: string }).templateId);
      return;
    }
    if (job.name === PROJECT_STORAGE_PURGE_JOB) {
      await this.runStoragePurge(job);
      return;
    }
    if (job.name === PROJECT_PURGE_JOB) {
      const purged = await this.lifecycle.purgeExpired();
      this.logger.log(`projects.purge_sweep_complete purged=${purged}`);
      return;
    }
    if (job.name === 'retention-sweep') {
      await this.deployments.runRetentionSweep();
      this.logger.log('publishing.retention_sweep_complete');
    }
  }

  /** DATA-DELETION X1.1: a still-failing purge after its last retry stays in the failed set as the dead letter and
   * is reported to Sentry, like the notification emails, so a deleted owner's files never sit forgotten. */
  private async runStoragePurge(job: Job): Promise<void> {
    try {
      await this.lifecycle.runStoragePurge((job.data as StoragePurgeJob).projectIds);
    } catch (error) {
      const attempts = job.opts.attempts ?? 1;
      if (job.attemptsMade + 1 >= attempts) {
        this.logger.error(
          `project_storage_purge.exhausted id=${job.id} attempts=${attempts}`,
          error instanceof Error ? error.stack : error,
        );
        captureException(error);
      }
      throw error;
    }
  }
}
