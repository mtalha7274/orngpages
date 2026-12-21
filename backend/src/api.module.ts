import { McpModule } from './mcp/mcp.module';
import { AlertsModule } from './alerts/alerts.module';
import { AiSettingsModule } from './ai-settings/ai-settings.module';
import { InstallKeysApiModule } from './install-keys/install-keys.module';
import { GitHubModule } from './integrations/github/github.module';
import { SupabaseBackendApiModule } from './integrations/supabase/supabase-api.module';
import { AppSeedModule } from './apps/seed/app-seed.module';
import { DataExportModule } from './data-export/data-export.module';
import { GeneralAppsModule } from './apps/runtime/general-apps.module';
import { AppAiModule } from './app-ai/app-ai.module';
import { OrngBotIntegrationApiModule } from './integrations/orngbot/orngbot-integration-api.module';
import { AppOwnerModule } from './apps/app-owner.module';
import { PreviewStoreApiModule } from './apps/app-api/app-api.module';
import { ContactsApiModule } from './contacts/contacts-api.module';
import { FormsApiModule } from './forms-api/forms-api.module';
import { type DynamicModule, Module } from '@nestjs/common';
import type { Edition } from './edition/edition';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { OwnershipLockInterceptor } from './projects/ownership-lock.interceptor';
import { AdminModule } from './admin/admin.module';
import { AppConfigModule } from './config/app-config.module';
import { AiModule } from './ai/ai.module';
import { AssetsModule } from './assets/assets.module';
import { AppLoggerModule } from './common/logging/logger.module';
import { AppThrottlerModule } from './common/throttler.module';
import { GLOBAL_PROVIDERS } from './common/global-providers';
import { AuthModule } from './auth/auth.module';
import { PreviewModule } from './preview/preview.module';
import { AgentModule } from './agent/agent.module';
import { DatabaseModule } from './database/database.module';
import { AccountFeaturesModule } from './features/account-features.module';
import { SeoModule } from './seo/seo.module';
import { AnalyticsModule } from './analytics/analytics.module';
import { DomainsModule } from './domains/domains.module';
import { EventsApiModule } from './events/events-api.module';
import { EventsModule } from './events/events.module';
import { PlatformModule } from './platform/platform.module';
import { ProjectLogModule } from './project-log/project-log.module';
import { DataLinkModule } from './apps/data-link/data-link.module';
import { DataLinkApiModule } from './apps/data-link/data-link-api.module';
import { ProjectLogApiModule } from './project-log/project-log-api.module';
import { HealthModule } from './health/health.module';
import { MailModule } from './mail/mail.module';
import { NotificationsModule } from './notifications/notifications.module';
import { CodeModule } from './code/code.module';
import { ProjectsModule } from './projects/projects.module';
import { PublishingModule } from './publishing/publishing.module';
import { QueueModule } from './queue/queue.module';
import { StorageModule } from './storage/storage.module';
import { UsersModule } from './users/users.module';

/**
 * The api process's root (OPEN-SOURCE-PLAN OS1.3): the core's modules, then the edition's ports and its hosted-only
 * modules (`edition/edition.ts`). `app.module.ts` is the hosted product's composition.
 */
@Module({})
export class ApiModule {
  static register(edition: Edition): DynamicModule {
    return {
      module: ApiModule,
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
            'auth',
            'stock',
            'ai',
            'spam',
            'cdn',
            'hosting',
            'billing',
            'admin',
          ],
        }),
        AppLoggerModule,
        AppThrottlerModule,
        DatabaseModule.forRoot(edition.entities),
        AccountFeaturesModule,
        QueueModule,
        EventsModule,
        PlatformModule,
        AiSettingsModule,
        InstallKeysApiModule,
        ProjectLogModule,
        DataLinkModule,
        DataLinkApiModule,
        ProjectLogApiModule,
        EventsApiModule,
        StorageModule,
        MailModule,
        AuthModule,
        UsersModule,
        AiModule,
        ProjectsModule,
        CodeModule,
        // MCP-SERVER-PLAN: 404 on every route unless MCP_SERVER_ENABLED.
        McpModule,
        AssetsModule,
        AgentModule,
        // Owners' SMS and WhatsApp alerts (their own Twilio account).
        AlertsModule,
        NotificationsModule,
        PublishingModule,
        AppOwnerModule,
        // PQ2.5: buyers in the builder's preview place test orders (the preview hosts are answered here).
        PreviewStoreApiModule,
        // The Leads tab (restored 2026-10-17).
        ContactsApiModule,
        // CODE-EXPORT-PLAN CE4: lead forms on exported copies (`POST /forms/:projectId`, Settings → form origins).
        FormsApiModule,
        DomainsModule,
        SeoModule,
        AnalyticsModule,
        PreviewModule,
        GeneralAppsModule,
        // AI-KEYS-PLAN: AI in owners' apps and their AI keys (404 unless AI_APP_ENABLED).
        AppAiModule,
        HealthModule,
        AdminModule,
        OrngBotIntegrationApiModule,
        // CODE-EXPORT-PLAN CE5: GitHub sync (off until the GitHub App's env is set).
        GitHubModule,
        // EXTERNAL-BACKEND-PLAN EB2: owners' own Supabase projects (off until the OAuth app's env is set).
        SupabaseBackendApiModule,
        // BUILDER-ENHANCEMENTS J4: an app's sample data follows its saves into the preview.
        AppSeedModule,
        // CODE-EXPORT-PLAN CE6.1: Download your data (Project → Settings).
        DataExportModule,
        edition.ports,
        ...edition.api,
      ],
      providers: [
        ...GLOBAL_PROVIDERS,
        OwnershipLockInterceptor,
        { provide: APP_INTERCEPTOR, useExisting: OwnershipLockInterceptor },
      ],
    };
  }
}
