import { Module } from '@nestjs/common';
import { CodeModule } from '../code/code.module';
import { SeoRedirectsModule } from './seo-redirects.module';
import { SeoReviewService } from './seo-review.service';

/** ANALYTICS-SEO-PLAN AS4.2: the SEO review, for the api's page and the agent's `seo_review` on the worker. */
@Module({
  imports: [CodeModule, SeoRedirectsModule],
  providers: [SeoReviewService],
  exports: [SeoReviewService],
})
export class SeoReviewModule {}
