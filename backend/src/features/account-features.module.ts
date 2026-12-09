import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from '../database/entities';
import { AccountFeaturesService } from './account-features.service';
import { RequiresFeatureGuard } from './requires-feature.guard';

/** CLONE-IMPORT-PLAN AF1: global, so any controller can use `@RequiresFeature(...)`. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([UserEntity])],
  providers: [AccountFeaturesService, RequiresFeatureGuard],
  exports: [AccountFeaturesService, RequiresFeatureGuard],
})
export class AccountFeaturesModule {}
