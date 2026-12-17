import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Job } from 'bullmq';
import { Repository } from 'typeorm';
import { AssetEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { LogAttachmentsService } from '../project-log/log-attachments.service';
import type { AssetJobData } from './assets.service';
import { AssetsService } from './assets.service';

/** Consumes the `assets` queue (B6.1.3): processes uploads over 3 MB that `AssetsController.confirm` couldn't
 * finish inline. Registered only in `WorkerModule` — never in the api process. */
@Processor(QUEUE_NAMES.assets)
export class AssetProcessingProcessor extends WorkerHost {
  private readonly logger = new Logger(AssetProcessingProcessor.name);

  constructor(
    private readonly assetsService: AssetsService,
    @InjectRepository(AssetEntity) private readonly assets: Repository<AssetEntity>,
    private readonly logAttachments: LogAttachmentsService,
  ) {
    super();
  }

  async process(job: Job<AssetJobData>): Promise<void> {
    if (job.name === 'process-upload') {
      const { projectId, assetId } = job.data as { projectId: string; assetId: string };
      const asset = await this.assets.findOne({ where: { id: assetId, projectId } });
      if (!asset) {
        this.logger.warn(`asset_processing.missing assetId=${assetId}`);
        return;
      }
      await this.assetsService.processUpload(projectId, asset);
      return;
    }
    if (job.name === 'cleanup-orphans') {
      const removed = await this.assetsService.cleanupOrphans();
      this.logger.log(`asset_processing.orphans_removed count=${removed}`);
    }
    if (job.name === 'cleanup-log-attachments') {
      const { unsent, expired } = await this.logAttachments.cleanup();
      this.logger.log(`log_attachments.cleanup unsent=${unsent} expired=${expired}`);
    }
  }
}
