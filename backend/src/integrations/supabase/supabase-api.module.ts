import { Module, type OnModuleInit } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../../auth/auth.module';
import { ProjectEntity } from '../../database/entities';
import {
  AccountDeletionHooks,
  AccountDeletionHooksModule,
} from '../../users/account-deletion-hooks';
import { SupabaseBackendService } from './supabase-backend.service';
import { ProjectBackendController, SupabaseCallbackController } from './supabase.controller';
import { SupabaseModule } from './supabase.module';

/** EXTERNAL-BACKEND-PLAN EB2: the Backend page's routes and the way back from Supabase (api process). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    AuthModule,
    AccountDeletionHooksModule,
    SupabaseModule,
  ],
  controllers: [ProjectBackendController, SupabaseCallbackController],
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
