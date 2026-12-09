import { Module } from '@nestjs/common';
import { SiteRedirectsService } from './redirects/site-redirects.service';

/** ANALYTICS-SEO-PLAN AS1.7: site redirects, used by code saves (renames) and publishing (record links). */
@Module({
  providers: [SiteRedirectsService],
  exports: [SiteRedirectsService],
})
export class SeoRedirectsModule {}
