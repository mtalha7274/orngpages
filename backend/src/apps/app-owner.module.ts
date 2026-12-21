import { AppDbModule } from './app-db.module';
import { CodeModule } from '../code/code.module';
import { RuntimeAuthSettingsController } from './runtime/runtime-auth-settings.controller';
import { RuntimeFilesController } from './runtime/runtime-files.controller';
import { RuntimeUsersController } from './runtime/runtime-users.controller';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectEntity } from '../database/entities';
import { AppOwnerController } from './app-owner.controller';
import { AppRecordsModule } from './app-records.module';
import { AgentStoreModule } from '../agent/agent-store.module';
import { SiteSecretsModule } from '../secrets/site-secrets.module';
import { SupabaseModule } from '../integrations/supabase/supabase.module';
import { StripeAppController } from './payments/stripe-app.controller';
import { StoreOwnerController } from './store/store-owner.controller';
import { StoreOwnerModule } from './store/store-owner.module';
import { ProjectCapabilitiesController } from './capabilities/project-capabilities.controller';
import { ProjectCapabilitiesModule } from './capabilities/project-capabilities.module';
import { AppUsageController } from './usage/app-usage.controller';
import { AppUsageModule } from './usage/app-usage.module';

/** DY2.5, DY3.9–3.10: the owner routes for records and the store, in the `api` process. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    AppRecordsModule,
    AppDbModule,
    CodeModule,
    SiteSecretsModule,
    // EXTERNAL-BACKEND-PLAN EB4.5: a saved key also goes to the owner's Supabase.
    SupabaseModule,
    // AD16: a secret saved from a chat card marks that card saved.
    AgentStoreModule,
    StoreOwnerModule,
    ProjectCapabilitiesModule,
    AppUsageModule,
  ],
  controllers: [
    StoreOwnerController,
    StripeAppController,
    AppOwnerController,
    RuntimeUsersController,
    RuntimeFilesController,
    RuntimeAuthSettingsController,
    ProjectCapabilitiesController,
    AppUsageController,
  ],
})
export class AppOwnerModule {}
