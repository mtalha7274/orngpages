import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProjectEntity } from '../../database/entities';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { SiteSecretsModule } from '../../secrets/site-secrets.module';
import { AppDbModule } from '../app-db.module';
import { CardPaymentsService } from './card-payments.service';

/** DY4: card payments through the owner's Stripe (api: connect; worker: checkouts, webhooks). Never in `apps`. */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    SiteSecretsModule,
    AppDbModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.store }),
  ],
  providers: [CardPaymentsService],
  exports: [CardPaymentsService],
})
export class CardPaymentsModule {}
