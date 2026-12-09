import { BullModule } from '@nestjs/bullmq';
import { QUEUE_NAMES } from '../queue/queue-names';
import {
  ProjectSettingsController,
  ProjectTransferRecipientController,
} from './project-transfers.controller';
import { ProjectTransfersService } from './project-transfers.service';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { DeploymentEntity, ProjectEntity } from '../database/entities';
import { PublishingModule } from '../publishing/publishing.module';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { SlugService } from './slug.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, DeploymentEntity]),
    AuthModule,
    PublishingModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.publishing }, { name: QUEUE_NAMES.integrations }),
  ],
  controllers: [ProjectsController, ProjectSettingsController, ProjectTransferRecipientController],
  providers: [ProjectsService, SlugService, ProjectTransfersService],
  exports: [SlugService, ProjectsService],
})
export class ProjectsModule {}
