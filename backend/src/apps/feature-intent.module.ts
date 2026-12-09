import { AppDbModule } from './app-db.module';
import { Module } from '@nestjs/common';
import { EntitlementModule } from '../plans/entitlement.module';
import { FeatureIntentService } from './feature-intent.service';
import { StoreContractService } from './store/store-contract';

/** APP-INTENT-PLAN AD3: for the intake tool and the runner (both in the worker). PROTOTYPE-QUALITY-PLAN PQ1.1: the store
 * contract, for check_site and the runner's checks. */
@Module({
  imports: [EntitlementModule, AppDbModule],
  providers: [FeatureIntentService, StoreContractService],
  exports: [FeatureIntentService, StoreContractService],
})
export class FeatureIntentModule {}
