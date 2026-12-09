import { createHmac } from 'node:crypto';
import { Controller, Get, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfigService } from '../config/app-config.service';
import { HostResolverService } from './host-resolver.service';

/** `GET /.well-known/orngpages-verify` (B12.4.3): the reachability proof `DnsChecker` fetches once DNS looks
 * right — an HMAC of the host it was reached on, so a misdirected proxy (pointing somewhere else entirely)
 * still fails the check even if its DNS records happen to look correct. */
@Controller('.well-known')
export class WellKnownController {
  constructor(
    private readonly hostResolver: HostResolverService,
    private readonly config: AppConfigService,
  ) {}

  @Get('orngpages-verify')
  verify(@Req() req: Request, @Res() res: Response): void {
    const host = req.headers.host;
    if (!host) {
      res.status(400).end();
      return;
    }
    const { TLS_ASK_SECRET } = this.config.get('hosting');
    const hmac = createHmac('sha256', TLS_ASK_SECRET)
      .update(this.hostResolver.normalize(host))
      .digest('hex');
    res.status(200).type('text/plain').send(hmac);
  }
}
