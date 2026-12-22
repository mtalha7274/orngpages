import { McpProcessingModule } from './mcp/worker/mcp-processing.module';
import { AiSettingsModule } from './ai-settings/ai-settings.module';
import { InstallKeysModule } from './install-keys/install-keys.module';
import { GitHubProcessingModule } from './integrations/github/github-processing.module';
import { SupabaseProcessingModule } from './integrations/supabase/supabase-processing.module';
import { AnalyticsProcessingModule } from './analytics/analytics-processing.module';
import { OrngBotSyncProcessingModule } from './integrations/orngbot/orngbot-sync-processing.module';
import { RuntimeCleanupService } from './apps/runtime/runtime-cleanup.service';
import { AppDbModule } from './apps/app-db.module';
import { type DynamicModule, Module } from '@nestjs/common';
import type { Edition } from './edition/edition';
import { AppConfigModule } from './config/app-config.module';
import { AiWorkerModule } from './ai/ai-worker.module';
import { AssetProcessingModule } from './assets/asset-processing.module';
import { AgentWorkerModule } from './agent/agent-worker.module';
import { AppLoggerModule } from './common/logging/logger.module';
import { DatabaseModule } from './database/database.module';
import { AccountFeaturesModule } from './features/account-features.module';
import { DomainProcessingModule } from './domains/domain-processing.module';
import { EventsModule } from './events/events.module';
import { PlatformModule } from './platform/platform.module';
import { ProjectLogModule } from './project-log/project-log.module';
import { DataLinkModule } from './apps/data-link/data-link.module';
import { MailModule } from './mail/mail.module';
import { NotificationsProcessingModule } from './notifications/notification-processing.module';
import { PublishProcessingModule } from './publishing/publish-processing.module';
import { QueueModule } from './queue/queue.module';
import { StorageModule } from './storage/storage.module';
import { PaymentsProcessingModule } from './apps/payments/payments-processing.module';
import { StoreProcessingModule } from './apps/store/store-processing.module';
import { UsageProcessingModule } from './apps/usage/usage-processing.module';
import { RetentionProcessingModule } from './retention/retention-processing.module';
import { WorkerLifecycleService } from './worker/worker-lifecycle.service';

/** The worker process's root (OPEN-SOURCE-PLAN OS1.3): the core's job consumers, then the edition's ports and its
 * hosted-only ones. `worker.module.ts` is the hosted product's composition. */
@Module({})
export class WorkerRootModule {
  static register(edition: Edition): DynamicModule {
    return {
      module: WorkerRootModule,
      imports: [
        AppConfigModule.forRoot({
          // DY4.1: owners' Stripe keys are encrypted and decrypted here (never in `apps`).
          siteSecrets: true,
          requiredGroups: [
            'core',
            'db',
            'redis',
            'storage',
            'mail',
            // The agent's tools import `AuthModule` (for `ProjectAccessGuard` in their own modules).
            'auth',
            'stock',
            'ai',
            'spam',
            'cdn',
            'hosting',
            'billing',
          ],
        }),
        AppLoggerModule,
        DatabaseModule.forRoot(edition.entities),
        AccountFeaturesModule,
        AppDbModule,
        QueueModule,
        EventsModule,
        PlatformModule,
        AiSettingsModule,
        InstallKeysModule,
        ProjectLogModule,
        DataLinkModule,
        StorageModule,
        MailModule,
        AssetProcessingModule,
        AiWorkerModule,
        AgentWorkerModule,
        NotificationsProcessingModule,
        PublishProcessingModule,
        DomainProcessingModule,
        StoreProcessingModule,
        PaymentsProcessingModule,
        UsageProcessingModule,
        RetentionProcessingModule,
        AnalyticsProcessingModule,
        OrngBotSyncProcessingModule,
        // CODE-EXPORT-PLAN CE5.6: GitHub pushes and webhook events (idle until the GitHub App's env is set).
        GitHubProcessingModule,
        // EXTERNAL-BACKEND-PLAN EB4.2: changes to owners' Supabase projects (idle until its env is set).
        SupabaseProcessingModule,
        // MCP-SERVER-PLAN 4.5: screenshots outside AI tools ask for (idle unless MCP_SERVER_ENABLED and one asks).
        McpProcessingModule,
        edition.ports,
        ...edition.worker,
      ],
      providers: [WorkerLifecycleService, RuntimeCleanupService],
    };
  }
}
