import { ExpressAdapter } from '@bull-board/express';
import { BullBoardModule } from '@bull-board/nestjs';
import { BullModule } from '@nestjs/bullmq';
import { Global, Module } from '@nestjs/common';
import basicAuth from 'express-basic-auth';
import { AppConfigModule } from '../config/app-config.module';
import { AppConfigService } from '../config/app-config.service';
import { QUEUE_NAMES } from './queue-names';

/**
 * Root BullMQ connection + default job options (B1.5.2). Producers (`BullModule.registerQueue`) are added
 * by the domain modules that need them (publishing, domains, notifications, ai, billing — B7/B10-B13);
 * processors are only ever registered in `WorkerModule`.
 *
 * Bull Board (B1.5.4) at `/admin/queues`: open in development, basic-auth gated when
 * `ADMIN_BASIC_AUTH_USER`/`_PASSWORD` are set, otherwise disabled (production's default).
 */
@Global()
@Module({
  imports: [
    AppConfigModule.forRoot({ requiredGroups: [] }),
    BullModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => ({
        connection: { url: config.get('redis').REDIS_URL },
        defaultJobOptions: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 2_000 },
          removeOnComplete: { age: 24 * 60 * 60 },
          removeOnFail: { age: 7 * 24 * 60 * 60 },
        },
      }),
    }),
    BullBoardModule.forRootAsync({
      inject: [AppConfigService],
      useFactory: (config: AppConfigService) => {
        const { NODE_ENV, ADMIN_BASIC_AUTH_USER, ADMIN_BASIC_AUTH_PASSWORD } = config.get('core');
        const credentials = ADMIN_BASIC_AUTH_USER && ADMIN_BASIC_AUTH_PASSWORD;
        if (NODE_ENV === 'production' && !credentials) {
          // No queues/routes are registered; the board is effectively disabled.
          return { route: '/admin/queues-disabled', adapter: ExpressAdapter };
        }
        return {
          route: '/admin/queues',
          adapter: ExpressAdapter,
          middleware: credentials
            ? basicAuth({
                users: { [ADMIN_BASIC_AUTH_USER]: ADMIN_BASIC_AUTH_PASSWORD },
                challenge: true,
              })
            : undefined,
        };
      },
    }),
  ],
  exports: [BullModule],
})
export class QueueModule {}

export { QUEUE_NAMES };
