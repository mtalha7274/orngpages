import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectEntity, ProjectIntegrationEntity } from '../../database/entities';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { OrngBotIntegrationService } from './orngbot-integration.service';

/**
 * ORNGBOT-APP-PLAN section 7: OrngPages as a client of OrngBot's public API. Imported by publishing (the popup on
 * render, the sync after a publish) and the api (the project card). Never imports `backend/src/assistant`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectIntegrationEntity, ProjectEntity]),
    BullModule.registerQueue({ name: QUEUE_NAMES.integrations }, { name: QUEUE_NAMES.publishing }),
  ],
  providers: [OrngBotIntegrationService],
  exports: [OrngBotIntegrationService],
})
export class OrngBotIntegrationModule {}
