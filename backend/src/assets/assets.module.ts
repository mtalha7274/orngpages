import { BullModule, InjectQueue } from '@nestjs/bullmq';
import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import type { Queue } from 'bullmq';
import { AuthModule } from '../auth/auth.module';
import {
  AssetEntity,
  DeploymentEntity,
  ProjectFileEntity,
  CodeVersionEntity,
  ProjectEntity,
} from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AssetsController } from './assets.controller';
import { AssetsService } from './assets.service';
import { ImageProcessingService } from './image-processing.service';
import { PexelsClient } from './pexels-client';
import type { AssetJobData } from './assets.service';

/** Api-process module: uploads, asset management, stock photo search/import (B6). Processing for uploads
 * over 3 MB is only ever run by `AssetProcessingModule` in the worker — this module just enqueues it. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AssetEntity,
      ProjectEntity,
      DeploymentEntity,
      ProjectFileEntity,
      CodeVersionEntity,
    ]),
    BullModule.registerQueue({ name: QUEUE_NAMES.assets }),
    AuthModule,
  ],
  controllers: [AssetsController],
  providers: [AssetsService, ImageProcessingService, PexelsClient],
  exports: [AssetsService],
})
export class AssetsModule implements OnModuleInit {
  constructor(@InjectQueue(QUEUE_NAMES.assets) private readonly assetQueue: Queue<AssetJobData>) {}

  /** Schedules the nightly orphan cleanup (B6.3.3). `upsertJobScheduler` is idempotent by its id, so calling
   * this on every boot just updates the existing scheduler rather than creating duplicates. */
  async onModuleInit(): Promise<void> {
    await this.assetQueue.upsertJobScheduler(
      'asset-orphan-cleanup',
      { pattern: '0 3 * * *' },
      { name: 'cleanup-orphans' },
    );
    // YOUR-AI-PLAN YA1.3: message attachments past their time lose their files, every hour.
    await this.assetQueue.upsertJobScheduler(
      'log-attachments-cleanup',
      { pattern: '17 * * * *' },
      { name: 'cleanup-log-attachments' },
    );
  }
}
