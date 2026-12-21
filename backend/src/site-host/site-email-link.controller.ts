import { Controller, Get, Req, Res } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import { Repository } from 'typeorm';
import { AppConfigService } from '../config/app-config.service';
import { ProjectBackendEntity } from '../database/entities';
import { openedEmailLink } from '../integrations/supabase/email-link';
import { siteOrigin } from '../projects/live-url';
import { HostResolverService } from './host-resolver.service';

/**
 * EXTERNAL-BACKEND-PLAN EB6.6, on the `sites` process: the link of a sign-in email, for a site whose sign-in is on its
 * owner's Supabase. The preview answers the same address itself (`PreviewHostService`).
 */
@Controller('_auth')
export class SiteEmailLinkController {
  constructor(
    private readonly hostResolver: HostResolverService,
    private readonly config: AppConfigService,
    @InjectRepository(ProjectBackendEntity)
    private readonly backends: Repository<ProjectBackendEntity>,
  ) {}

  @Get('open')
  async open(@Req() req: Request, @Res() res: Response): Promise<void> {
    // The token is in the address: no cache keeps it, and no page after it is told where the visitor came from.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const host = req.headers.host;
    const site = host ? await this.hostResolver.resolve(host) : null;
    if (site?.redirectTo) {
      res.redirect(302, `${site.redirectTo}${req.originalUrl}`);
      return;
    }
    if (!host || !site || site.status !== 'PUBLISHED') {
      res.status(404).end();
      return;
    }
    const backend = await this.backends.findOne({
      where: { projectId: site.projectId },
      select: { id: true, ref: true },
    });
    const origin = siteOrigin(host.toLowerCase(), this.config.get('core'));
    res.redirect(303, openedEmailLink(origin, backend?.ref ?? null, req.query));
  }
}
