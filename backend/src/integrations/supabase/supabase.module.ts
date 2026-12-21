import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppDbModule } from '../../apps/app-db.module';
import {
  BackendChangeEntity,
  BackendStepEntity,
  ProjectBackendEntity,
  ProjectEntity,
  SupabaseConnectionEntity,
} from '../../database/entities';
import { CodeModule } from '../../code/code.module';
import { RedisModule } from '../../redis/redis.module';
import { SiteSecretsModule } from '../../secrets/site-secrets.module';
import { SupabaseAppService } from './supabase-app.service';
import { SupabaseBackendService } from './supabase-backend.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { SupabaseChangesService } from './supabase-changes.service';
import { SupabaseDatabaseService } from './supabase-database.service';
import { SupabaseFunctionsService } from './supabase-functions.service';
import { SupabaseEmailsService } from './supabase-emails.service';
import { SupabaseSecretsService } from './supabase-secrets.service';
import { SupabaseOverviewService } from './supabase-overview.service';
import { SupabasePublishCheckService } from './supabase-publish-check.service';
import { SupabaseReaderService } from './supabase-reader.service';
import { SupabaseSignInService } from './supabase-sign-in.service';
import { SupabaseStepsService } from './supabase-steps.service';
import { SupabaseSiteFilesService } from './supabase-site-files.service';

/**
 * EXTERNAL-BACKEND-PLAN EB2: owners' own Supabase projects, for the api and the worker (never the internet-facing
 * `apps` process: it has no master keys, and live sites talk to Supabase directly).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      SupabaseConnectionEntity,
      ProjectBackendEntity,
      BackendChangeEntity,
      BackendStepEntity,
      ProjectEntity,
    ]),
    AppDbModule,
    CodeModule,
    RedisModule,
    SiteSecretsModule,
  ],
  providers: [
    SupabaseAppService,
    SupabaseConnectionsService,
    SupabaseBackendService,
    SupabaseSiteFilesService,
    SupabaseChangesService,
    SupabaseDatabaseService,
    SupabaseSecretsService,
    SupabaseEmailsService,
    SupabaseFunctionsService,
    SupabaseOverviewService,
    SupabasePublishCheckService,
    SupabaseReaderService,
    SupabaseSignInService,
    SupabaseStepsService,
  ],
  exports: [
    SupabaseAppService,
    SupabaseConnectionsService,
    SupabaseBackendService,
    SupabaseSiteFilesService,
    SupabaseChangesService,
    SupabaseDatabaseService,
    SupabaseSecretsService,
    SupabaseEmailsService,
    SupabaseFunctionsService,
    SupabaseOverviewService,
    SupabasePublishCheckService,
    SupabaseReaderService,
    SupabaseSignInService,
    SupabaseStepsService,
  ],
})
export class SupabaseModule {}
