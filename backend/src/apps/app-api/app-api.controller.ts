import { Controller, Get, Header, UseGuards } from '@nestjs/common';
import { type AppSite } from './app-site.service';
import { AppSiteGuard, CurrentAppSite } from './app-site.guard';

/**
 * DYNAMIC-SITES-PLAN §3.3: the App API, `/_api/v1/*` on every site host (same origin as the page, so no CORS and no key
 * in the browser). The first slice adds only store endpoints (DY3); there are no generic collection reads (§5.2).
 */
@Controller('_api/v1')
@UseGuards(AppSiteGuard)
export class AppApiController {
  /** Whether this host has a live app; the store islands check it before showing checkout. */
  @Get('status')
  @Header('Cache-Control', 'no-store')
  status(@CurrentAppSite() site: AppSite) {
    return {
      ok: true,
      currency: site.definition.settings.currency,
    };
  }
}
