import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentStoreModule } from '../agent/agent-store.module';
import { AuthModule } from '../auth/auth.module';
import { SiteTemplateEntity, UserEntity } from '../database/entities';
import { QUEUE_NAMES } from '../queue/queue-names';
import { TemplatesModule } from '../templates/templates.module';
import { AdminAiSettingsController } from './admin-ai-settings.controller';
import { AdminAuditModule } from './admin-audit.module';
import { AdminAuthController } from './admin-auth.controller';
import { AdminFeaturesController } from './admin-features.controller';
import { AdminQualityService } from './admin-quality.service';
import { AdminReportsController } from './admin-reports.controller';
import { AdminReportsService } from './admin-reports.service';
import { AdminRunsService } from './admin-runs.service';
import { AdminSessionService } from './admin-session.service';
import { AdminTemplatesController } from './admin-templates.controller';
import { AdminGuard } from './admin.guard';

/**
 * ADMIN-PLAN: the operator dashboard's API (`/api/v1/admin/*`) on the api process, behind the admin login
 * (`AdminGuard`). The core's admin (OPEN-SOURCE-PLAN OS1.3): sign-in, AI settings, templates, features, AI usage and
 * quality, agent runs, the audit log and system health. The hosted product adds its operator pages (accounts, sites,
 * plans, re-engagement, the overview and credit ledger) in `cloud/admin/cloud-admin.module.ts`.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([UserEntity, SiteTemplateEntity]),
    JwtModule.register({}),
    // The system page's queue counts.
    BullModule.registerQueue(...Object.values(QUEUE_NAMES).map((name) => ({ name }))),
    AdminAuditModule,
    AuthModule,
    AgentStoreModule,
    TemplatesModule,
  ],
  controllers: [
    AdminAuthController,
    AdminReportsController,
    AdminTemplatesController,
    AdminFeaturesController,
    AdminAiSettingsController,
  ],
  providers: [
    AdminSessionService,
    AdminGuard,
    AdminReportsService,
    AdminRunsService,
    AdminQualityService,
  ],
  exports: [AdminSessionService, AdminGuard, AdminRunsService, AdminAuditModule],
})
export class AdminModule {}
