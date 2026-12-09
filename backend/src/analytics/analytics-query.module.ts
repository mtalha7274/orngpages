import { Module } from '@nestjs/common';
import { AnalyticsQueryService } from './analytics-query.service';

/** ANALYTICS-SEO-PLAN AS3: reading the rollups, for the api's page and the agent's tool on the worker. */
@Module({
  providers: [AnalyticsQueryService],
  exports: [AnalyticsQueryService],
})
export class AnalyticsQueryModule {}
