import { SeoReviewModule } from '../seo/seo-review.module';
import { AnalyticsQueryModule } from '../analytics/analytics-query.module';
import { AppDbModule } from '../apps/app-db.module';
import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { AppRecordsModule } from '../apps/app-records.module';
import { FeatureIntentModule } from '../apps/feature-intent.module';
import { ProjectCapabilitiesModule } from '../apps/capabilities/project-capabilities.module';
import { StoreOwnerModule } from '../apps/store/store-owner.module';
import { EntitlementModule } from '../plans/entitlement.module';
import { AssetsModule } from '../assets/assets.module';
import { AuthModule } from '../auth/auth.module';
import { SiteSecretsModule } from '../secrets/site-secrets.module';
import { OrngBotIntegrationModule } from '../integrations/orngbot/orngbot-integration.module';
import {
  AssetEntity,
  DeploymentEntity,
  PageSectionEntity,
  ProjectEntity,
} from '../database/entities';
import { CodeModule } from '../code/code.module';
import { AgentStoreModule } from '../agent/agent-store.module';
import { DomainsModule } from '../domains/domains.module';
import { PublishingModule } from '../publishing/publishing.module';
import { SiteImporterService } from '../site-import/site-importer.service';
import { AGENT_TOOL_PROVIDERS } from './tools';
import { SharedToolsModule } from './tools/shared/shared-tools.module';
import { ToolRegistry } from './tools/tool-registry.service';

/**
 * The AI's typed tools (B9.2/B9.3), with every module the tools need.
 * Imported only by the worker's `AgentWorkerModule` (AGENT-PLAN A7.5): tools run where runs run.
 */
@Module({
  imports: [
    DiscoveryModule,
    TypeOrmModule.forFeature([
      PageSectionEntity,
      AssetEntity,
      ProjectEntity,
      // Only for `GetPublishStatusTool`'s own `@InjectRepository(DeploymentEntity)`: `PublishingModule`
      // doesn't re-export its `TypeOrmModule.forFeature` registrations.
      DeploymentEntity,
    ]),
    AuthModule,
    AiModule,
    AssetsModule,
    CodeModule,
    PublishingModule,
    // ORNGBOT-APP-PLAN BA7: the privacy policy mentions the OrngBot popup when a project shows it.
    OrngBotIntegrationModule,
    DomainsModule,
    AppRecordsModule,
    AppDbModule,
    FeatureIntentModule,
    ProjectCapabilitiesModule,
    // APP-INTENT-PLAN AD16: list_secrets reads names only (the worker has the master key for Stripe calls).
    SiteSecretsModule,
    EntitlementModule,
    StoreOwnerModule,
    AnalyticsQueryModule,
    SeoReviewModule,
    // CHAT-ATTACHMENTS-PLAN FA5.2: read_attachment reads the chat's files through TextAttachmentsService.
    AgentStoreModule,
    // EXTERNAL-BACKEND-PLAN EB9.1: the tools a connected AI has over MCP.
    SharedToolsModule,
  ],
  providers: [ToolRegistry, SiteImporterService, ...AGENT_TOOL_PROVIDERS],
  exports: [ToolRegistry],
})
export class ChatToolsModule {}
