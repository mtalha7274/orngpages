import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppDbModule } from '../../apps/app-db.module';
import {
  ProjectBackendEntity,
  ProjectEntity,
  SupabaseConnectionEntity,
} from '../../database/entities';
import { CodeModule } from '../../code/code.module';
import { RedisModule } from '../../redis/redis.module';
import { SupabaseAppService } from './supabase-app.service';
import { SupabaseBackendService } from './supabase-backend.service';
import { SupabaseConnectionsService } from './supabase-connections.service';
import { SupabaseSiteFilesService } from './supabase-site-files.service';

/**
 * EXTERNAL-BACKEND-PLAN EB2: owners' own Supabase projects, for the api and the worker (never the internet-facing
 * `apps` process: it has no master keys, and live sites talk to Supabase directly).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([SupabaseConnectionEntity, ProjectBackendEntity, ProjectEntity]),
    AppDbModule,
    CodeModule,
    RedisModule,
  ],
  providers: [
    SupabaseAppService,
    SupabaseConnectionsService,
    SupabaseBackendService,
    SupabaseSiteFilesService,
  ],
  exports: [
    SupabaseAppService,
    SupabaseConnectionsService,
    SupabaseBackendService,
    SupabaseSiteFilesService,
  ],
})
export class SupabaseModule {}
