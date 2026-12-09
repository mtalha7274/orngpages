import { AnalyticsCollectionModule } from '../../analytics/analytics-collection.module';
import { GeneralAppsModule } from '../runtime/general-apps.module';
import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TurnstileVerifier } from '../../common/turnstile';
import { QUEUE_NAMES } from '../../queue/queue-names';
import { RedisModule } from '../../redis/redis.module';
import { HostResolutionModule } from '../../site-host/host-resolution.module';
import { AppDbModule } from '../app-db.module';
import { AppApiController } from './app-api.controller';
import { AppSiteGuard } from './app-site.guard';
import { AppSiteService } from './app-site.service';
import { PaymentsBridge } from './payments-bridge';
import { StorePublicService } from './store-public.service';
import { StoreRateLimiter } from './store-rate-limiter';
import { StoreController } from './store.controller';
import { StripeWebhookController } from './stripe-webhook.controller';

/**
 * DY1.5: the App API. Runs in the `apps` process (`main-apps.ts`), or inside `sites` when `APP_API_IN_SITES` is set
 * (development). Data goes through `AppDbService.withAppScope` only.
 */
@Module({
  imports: [
    HostResolutionModule,
    AnalyticsCollectionModule,
    GeneralAppsModule,
    AppDbModule,
    RedisModule,
    // DY3: order emails and stock refreshes go to the worker (the BullMQ connection comes from the process root).
    BullModule.registerQueue({ name: QUEUE_NAMES.store }),
    // DY4: card payments are done by the worker (it holds the owners' keys); this process asks and waits.
    BullModule.registerQueue({ name: QUEUE_NAMES.payments }),
  ],
  controllers: [AppApiController, StoreController, StripeWebhookController],
  providers: [
    AppSiteService,
    AppSiteGuard,
    StorePublicService,
    StoreRateLimiter,
    TurnstileVerifier,
    PaymentsBridge,
  ],
})
export class AppApiModule {}

/**
 * PROTOTYPE-QUALITY-PLAN PQ2.5: the store's buyer routes in the api process, which answers the builder's preview hosts.
 * `AppSiteGuard` lets only a signed preview host through here (published sites resolve too, but their hosts never
 * reach this process), so a buyer in the preview places a test order instead of reading "works once published".
 */
@Module({
  imports: [
    HostResolutionModule,
    AnalyticsCollectionModule,
    GeneralAppsModule,
    AppDbModule,
    RedisModule,
    BullModule.registerQueue({ name: QUEUE_NAMES.store }),
    BullModule.registerQueue({ name: QUEUE_NAMES.payments }),
  ],
  controllers: [StoreController],
  providers: [
    AppSiteService,
    AppSiteGuard,
    StorePublicService,
    StoreRateLimiter,
    TurnstileVerifier,
    PaymentsBridge,
  ],
})
export class PreviewStoreApiModule {}
