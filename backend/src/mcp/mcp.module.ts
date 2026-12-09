import { type MiddlewareConsumer, Module, type NestModule, RequestMethod } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  AgentMessageEntity,
  DeploymentEntity,
  AgentRunEntity,
  McpBuilderSessionEntity,
  CodeVersionEntity,
  McpClientEntity,
  McpGrantEntity,
  McpGrantProjectEntity,
  McpTokenEntity,
  McpToolCallEntity,
  ProjectEntity,
  UserEntity,
} from '../database/entities';
import { BullModule } from '@nestjs/bullmq';
import { AgentStoreModule } from '../agent/agent-store.module';
import { AiModule } from '../ai/ai.module';
import { AppDbModule } from '../apps/app-db.module';
import { FeatureIntentModule } from '../apps/feature-intent.module';
import { PublishingModule } from '../publishing/publishing.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { McpScreenshotBridge } from './server/screenshot-bridge';
import { McpSiteTools } from './server/site.tools';
import { EntitlementModule } from '../plans/entitlement.module';
import { CodeSaveLimiter } from '../code/code-save-limiter';
import { CodeModule } from '../code/code.module';
import { AccountFeaturesModule } from '../features/account-features.module';
import { McpAuditService } from './mcp-audit.service';
import { McpLeaseService } from './mcp-lease.service';
import { McpServerFactory } from './server/mcp-server.factory';
import { McpWriteTools } from './server/write.tools';
import { McpProjectTools } from './server/project.tools';
import { McpDataTools } from './server/data.tools';
import { McpBusinessTools } from './server/business.tools';
import { McpFindTools } from './server/find.tools';
import { AppRecordsModule } from '../apps/app-records.module';
import { ProjectCapabilitiesModule } from '../apps/capabilities/project-capabilities.module';
import { StoreOwnerModule } from '../apps/store/store-owner.module';
import { AnalyticsQueryModule } from '../analytics/analytics-query.module';
import { AssetsModule } from '../assets/assets.module';
import { ContactsModule } from '../contacts/contacts.module';
import { DomainsModule } from '../domains/domains.module';
import { SeoReviewModule } from '../seo/seo-review.module';
import { ProjectsModule } from '../projects/projects.module';
import { DEFAULT_MCP_WAITS, MCP_WAITS } from './server/waits';
import { McpProjectAccess } from './server/project-access';
import { McpReadTools } from './server/read.tools';
import { ChangePictures } from './server/change-pictures';
import { McpLogBridge } from './server/log-bridge';
import { McpLogTools } from './server/log.tools';
import { SiteSecretsModule } from '../secrets/site-secrets.module';
import { McpController } from './mcp.controller';
import { McpEnabledGuard } from './mcp-enabled.guard';
import { McpEnabledMiddleware } from './mcp-enabled.middleware';
import { McpRateLimiter } from './mcp-rate-limiter';
import { McpTokenGuard } from './mcp-token.guard';
import { McpConnectionsController } from './oauth/connections.controller';
import { McpProjectActivityController } from './oauth/project-activity.controller';
import { McpOAuthController } from './oauth/oauth.controller';
import {
  CIMD_FETCHER,
  defaultCimdFetcher,
  OAuthClientsService,
} from './oauth/oauth-clients.service';
import { McpOAuthService } from './oauth/oauth.service';
import { WellKnownController } from './well-known.controller';

/** MCP-SERVER-PLAN: the MCP server and its OAuth server, in the api process. Every route 404s with the flag off. */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      AgentMessageEntity,
      DeploymentEntity,
      AgentRunEntity,
      McpBuilderSessionEntity,
      CodeVersionEntity,
      McpClientEntity,
      McpGrantEntity,
      McpGrantProjectEntity,
      McpTokenEntity,
      McpToolCallEntity,
      ProjectEntity,
      UserEntity,
    ]),
    AccountFeaturesModule,
    CodeModule,
    AppDbModule,
    EntitlementModule,
    FeatureIntentModule,
    PublishingModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.mcp }),
    // MC10: our builder, driven by an outside app (charged like a chat message).
    AgentStoreModule,
    AiModule,
    // MC11.6: create_project goes through the dashboard's own ProjectsService (its caps).
    ProjectsModule,
    // MF4: request_secret checks the project's secrets by name (never their values).
    SiteSecretsModule,
    // MCP-FIRST-PLAN MF6: the services our agent's tools use, for the tools that do the same.
    AppRecordsModule,
    ProjectCapabilitiesModule,
    StoreOwnerModule,
    DomainsModule,
    AnalyticsQueryModule,
    SeoReviewModule,
    AssetsModule,
    ContactsModule,
  ],
  controllers: [
    McpController,
    WellKnownController,
    McpOAuthController,
    McpConnectionsController,
    McpProjectActivityController,
  ],
  providers: [
    McpEnabledGuard,
    McpTokenGuard,
    McpRateLimiter,
    McpAuditService,
    McpProjectAccess,
    McpReadTools,
    McpWriteTools,
    McpSiteTools,
    McpProjectTools,
    McpLogTools,
    McpLogBridge,
    ChangePictures,
    McpDataTools,
    McpBusinessTools,
    McpFindTools,
    McpScreenshotBridge,
    McpLeaseService,
    // Stateless (Redis counters); the Code view's own buckets, shared with owner saves.
    CodeSaveLimiter,
    McpServerFactory,
    McpOAuthService,
    OAuthClientsService,
    { provide: CIMD_FETCHER, useValue: defaultCimdFetcher },
    { provide: MCP_WAITS, useValue: DEFAULT_MCP_WAITS },
  ],
  exports: [McpOAuthService, McpLeaseService],
})
export class McpModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(McpEnabledMiddleware)
      .forRoutes(
        { path: 'oauth/{*path}', method: RequestMethod.ALL },
        { path: 'mcp-connections/{*path}', method: RequestMethod.ALL },
        { path: 'mcp-connections', method: RequestMethod.ALL },
      );
  }
}
