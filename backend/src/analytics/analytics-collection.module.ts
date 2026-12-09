import { Module } from '@nestjs/common';
import { RedisModule } from '../redis/redis.module';
import { AnalyticsCollectorService } from './collector.service';
import { GeoService } from './geo.service';

/** ANALYTICS-SEO-PLAN AS2: counting visits on the `sites` process (and the App API's sign-ups and orders, AS2.6). */
@Module({
  imports: [RedisModule],
  providers: [AnalyticsCollectorService, GeoService],
  exports: [AnalyticsCollectorService],
})
export class AnalyticsCollectionModule {}
