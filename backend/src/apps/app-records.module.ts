import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { EntitlementModule } from '../plans/entitlement.module';
import { CodeModule } from '../code/code.module';
import { QUEUE_NAMES } from '../queue/queue-names';
import { AppDbModule } from './app-db.module';

import { AppRecordsService } from './app-records.service';
import { DataRefreshScheduler } from './data-refresh.scheduler';

/** DY2.3/DY2.5: record writes for the owner routes and the AI's tools, and the data refresh they trigger. */
@Module({
  imports: [
    AppDbModule,
    CodeModule,
    EntitlementModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.apps }),
  ],
  providers: [AppRecordsService, DataRefreshScheduler],
  exports: [AppRecordsService, DataRefreshScheduler, AppDbModule],
})
export class AppRecordsModule {}
