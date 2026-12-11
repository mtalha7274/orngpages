import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { ProjectEntity } from '../database/entities';
import { AnalyticsCollectionModule } from './analytics-collection.module';
import { AnalyticsQueryModule } from './analytics-query.module';
import { AnalyticsController } from './analytics.controller';

/** ANALYTICS-SEO-PLAN AS3: the api side of Analytics (the page's numbers; the agent's `get_analytics`). */
@Module({
  imports: [
    TypeOrmModule.forFeature([ProjectEntity]),
    AuthModule,
    AnalyticsCollectionModule,
    AnalyticsQueryModule,
  ],
  controllers: [AnalyticsController],
  providers: [ProjectAccessGuard],
})
export class AnalyticsModule {}
