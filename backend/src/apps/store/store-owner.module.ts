import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EntitlementModule } from '../../plans/entitlement.module';
import { CodeModule } from '../../code/code.module';
import { ProjectEntity } from '../../database/entities';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { AppRecordsModule } from '../app-records.module';
import { CardPaymentsModule } from '../payments/card-payments.module';
import { OrdersTableService } from './orders-table';
import { StoreOwnerService } from './store-owner.service';

/** DY3.9–3.12: the store's owner side, for the owner routes (api) and the AI's store tools (worker). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    AppRecordsModule,
    CodeModule,
    EntitlementModule,
    CardPaymentsModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.store }),
  ],
  providers: [StoreOwnerService, OrdersTableService],
  exports: [StoreOwnerService, OrdersTableService, CardPaymentsModule],
})
export class StoreOwnerModule {}
