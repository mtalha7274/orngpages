import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectEntity } from '../../database/entities';
import { OrngBotIntegrationModule } from '../../integrations/orngbot/orngbot-integration.module';
import { FeatureIntentModule } from '../feature-intent.module';
import { ProjectCapabilitiesService } from './project-capabilities.service';

/** CAPABILITIES-PLAN CB2: for the owner's picker (api) and the AI's enable_capability tool (worker). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    FeatureIntentModule,
    OrngBotIntegrationModule,
  ],
  providers: [ProjectCapabilitiesService],
  exports: [ProjectCapabilitiesService],
})
export class ProjectCapabilitiesModule {}
