import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AssetEntity,
  DeploymentEntity,
  ProjectFileEntity,
  CodeVersionEntity,
  ProjectEntity,
} from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AssetProcessingProcessor } from './asset-processing.processor';
import { AssetsService } from './assets.service';
import { ImageProcessingService } from './image-processing.service';
import { PexelsClient } from './pexels-client';

/** Worker-process counterpart of `AssetsModule`: consumes the `assets` queue — large-upload processing and
 * the nightly orphan sweep (B6.1.3, B6.3.3). No controller; never imported by the api process. */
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
  ],
  providers: [AssetsService, ImageProcessingService, PexelsClient, AssetProcessingProcessor],
})
export class AssetProcessingModule {}
