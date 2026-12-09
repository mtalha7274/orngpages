import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { CardPaymentsModule } from './card-payments.module';
import { PaymentsProcessor } from './payments.processor';

/** DY4.5–DY4.6: the `payments` queue's consumer (worker only). */
@Module({
  imports: [CardPaymentsModule, BullModule.registerQueue({ name: QUEUE_NAMES.payments })],
  providers: [PaymentsProcessor],
})
export class PaymentsProcessingModule {}
