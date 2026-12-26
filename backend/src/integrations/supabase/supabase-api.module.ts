import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AgentModule } from '../../agent/agent.module';
import { AppDbModule } from '../../apps/app-db.module';
import { MailModule } from '../../mail/mail.module';
import { RedisModule } from '../../redis/redis.module';
import { AuthModule } from '../../auth/auth.module';
import { ProjectBackendEntity, ProjectEntity } from '../../database/entities';
import {
  AccountDeletionHooks,
  AccountDeletionHooksModule,
} from '../../users/account-deletion-hooks';
import { SupabaseBackendService } from './supabase-backend.service';
import { SupabaseEmailHookService } from './supabase-email-hook.service';
import {
  ProjectBackendController,
  SupabaseCallbackController,
  SupabaseEmailHookController,
} from './supabase.controller';
import { SupabaseModule } from './supabase.module';

/** EXTERNAL-BACKEND-PLAN EB2: the Supabase page's routes and the way back from Supabase (api process). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity, ProjectBackendEntity]),
    AuthModule,
    // EB9.3: what the owner did for the chat's work starts it again.
    AgentModule,
    AccountDeletionHooksModule,
    SupabaseModule,
    AppDbModule,
    MailModule,
    RedisModule,
  ],
  controllers: [ProjectBackendController, SupabaseCallbackController, SupabaseEmailHookController],
  providers: [SupabaseEmailHookService],
})
export class SupabaseBackendApiModule implements OnModuleInit {
  constructor(
    private readonly hooks: AccountDeletionHooks,
    private readonly backends: SupabaseBackendService,
  ) {}

  onModuleInit(): void {
    // EB2.6: a deleted account's approvals are given back to Supabase; its Supabase projects stay as they are.
    this.hooks.register((userId) => this.backends.releaseAccount(userId));
  }
}
