/* eslint-disable no-await-in-loop -- streams, parts and rows are handled one at a time on purpose: memory stays bounded
   whatever the project's size, and the order is the file's order. */
import { InjectQueue, Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger, Module, type OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import type { Job, Queue } from 'bullmq';
import { DataSource, In, IsNull, LessThan } from 'typeorm';
import { ProjectPackageEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { StorageService } from '../storage/storage.service';
import {
  type ExportJobData,
  type ImportJobData,
  PACKAGE_BUCKET,
  PACKAGE_JOBS,
  PACKAGE_ROW_TTL_MS,
} from './package-jobs';
import { PackageExportService } from './package-export.service';
import { PackageImportService } from './package-import.service';
import { ProjectPackagesCoreModule } from './project-packages-core.module';

/** An import or export the worker lost (a deploy mid-job) is failed after this long, so it can be tried again. */
const STUCK_MS = 6 * 60 * 60 * 1000;

/**
 * OS6.1, OS6.5, OS6.22: builds export files, reads imports, and the hourly sweep: files past their day are removed
 * (exports "expired", stale uploads aborted), jobs a lost worker left are failed, and rows go after a week.
 */
@Processor(QUEUE_NAMES.packages, { concurrency: 2, lockDuration: 5 * 60_000 })
export class ProjectPackagesProcessor extends WorkerHost {
  private readonly logger = new Logger(ProjectPackagesProcessor.name);

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly storage: StorageService,
    private readonly exports: PackageExportService,
    private readonly imports: PackageImportService,
  ) {
    super();
  }

  async process(job: Job): Promise<void> {
    switch (job.name) {
      case PACKAGE_JOBS.export:
        await this.exports.build(job.data as ExportJobData);
        return;
      case PACKAGE_JOBS.import:
        await this.imports.run(job.data as ImportJobData);
        return;
      case PACKAGE_JOBS.sweep:
        await this.sweep();
        return;
      default:
        this.logger.warn(`packages.unknown_job ${job.name}`);
    }
  }

  async sweep(): Promise<void> {
    const rows = this.dataSource.getRepository(ProjectPackageEntity);
    const now = new Date();
    const stale = await rows.find({
      where: { expiresAt: LessThan(now), status: In(['uploading', 'done', 'failed', 'cancelled']) },
      take: 500,
    });
    for (const row of stale) {
      if (row.storageKey) {
        if (row.uploadId) {
          await this.storage
            .abortMultipart(PACKAGE_BUCKET, row.storageKey, row.uploadId)
            .catch(() => undefined);
        }
        await this.storage
          .deletePrefix(PACKAGE_BUCKET, `packages/${row.id}/`)
          .catch(() => undefined);
      }
      await rows.update(row.id, {
        storageKey: null,
        uploadId: null,
        ...(row.direction === 'export' && row.status === 'done'
          ? { status: 'expired' as const }
          : {}),
        ...(row.status === 'uploading'
          ? {
              status: 'failed' as const,
              error: 'The upload didn’t finish within a day. Import the file again.',
            }
          : {}),
      });
    }
    // A job a lost worker left behind: its export is failed (the file is half made), its import cleaned up.
    const stuck = await rows.find({
      where: {
        status: In(['queued', 'working']),
        updatedAt: LessThan(new Date(now.getTime() - STUCK_MS)),
      },
      take: 100,
    });
    for (const row of stuck) {
      if (row.direction === 'import' && row.projectId) {
        await this.dataSource.query('DELETE FROM projects WHERE id = $1', [row.projectId]);
        await Promise.allSettled([
          this.storage.deletePrefix('assets', `assets/${row.projectId}/`),
          this.storage.deletePrefix('sites', `sites/${row.projectId}/`),
        ]);
      }
      await rows.update(row.id, {
        status: 'failed',
        step: null,
        projectId: row.direction === 'import' ? null : row.projectId,
        error: 'This stopped partway. Try again.',
      });
    }
    // The list keeps a week of history; by then every file is long gone.
    await rows.delete({
      createdAt: LessThan(new Date(now.getTime() - PACKAGE_ROW_TTL_MS)),
      storageKey: IsNull(),
      status: In(['done', 'failed', 'cancelled', 'expired']),
    });
  }
}

/** The worker side of OS6. */
@Module({
  imports: [ProjectPackagesCoreModule],
  providers: [ProjectPackagesProcessor],
})
export class ProjectPackagesProcessingModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.packages) private readonly queue: Queue) {}

  async onModuleInit(): Promise<void> {
    await this.queue.upsertJobScheduler(
      'package-sweep',
      { pattern: '17 * * * *' },
      { name: PACKAGE_JOBS.sweep },
    );
  }
}
