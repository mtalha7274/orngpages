import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectEntity, SubscriptionEntity } from '../database/entities';
import { EntitlementService } from './entitlement.service';

/**
 * Standalone module for `EntitlementService` (B13.4.1), split out from `BillingModule` so any process/module
 * can check entitlement without pulling in the full billing controller, webhook or payment client — `AuthModule`
 * (for `EntitlementGuard`) and `ChatModule` (for `PublishSiteTool`'s own check) both just need this.
 */
@Module({
  imports: [TypeOrmModule.forFeature([SubscriptionEntity, ProjectEntity])],
  providers: [EntitlementService],
  exports: [EntitlementService],
})
export class EntitlementModule {}
