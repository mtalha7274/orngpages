import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Request, Response } from 'express';
import { VisitBeaconSchema } from '@repo/shared';
import { Repository } from 'typeorm';
import { AnalyticsCollectorService, type Visitor } from '../analytics/collector.service';
import { isCountedAgent } from '../analytics/user-agent';
import { ProjectEntity } from '../database/entities';
import { HostResolverService } from './host-resolver.service';

/**
 * EXPERIENCE-PLAN U5.2/U8.2 on the `sites` process: the visit beacon and call taps (ANALYTICS-SEO-PLAN AS2: counted
 * by `AnalyticsCollectorService`, no cookies, no visitor rows), and the live "Closed today" banner.
 */
@Controller('_forms')
export class SiteStatsController {
  constructor(
    private readonly hostResolver: HostResolverService,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    private readonly analytics: AnalyticsCollectorService,
  ) {}

  @Post('visit')
  @HttpCode(204)
  async visit(@Req() req: Request, @Body() body: unknown): Promise<void> {
    const beacon = VisitBeaconSchema.safeParse(body);
    const visitor = beacon.success ? await this.visitor(req) : null;
    if (!visitor || !beacon.success) {
      return;
    }
    const host = this.hostResolver.normalize(req.headers.host!);
    await this.analytics.pageview({
      visitor,
      beacon: beacon.data,
      siteHost: host,
      platformHost: this.hostResolver.isPlatformHost(host),
      cfCountry: req.headers['cf-ipcountry'] as string | undefined,
    });
  }

  /** U8.3: a tap on a phone number is a lead too (AS2.11: WhatsApp taps aren't counted any more). */
  @Post('tap')
  @HttpCode(204)
  async tap(@Req() req: Request, @Body() body: unknown): Promise<void> {
    const kind = (body as { kind?: unknown } | null)?.kind;
    const visitor = kind === 'call' ? await this.visitor(req) : null;
    if (visitor) {
      await this.analytics.action(visitor, 'call');
    }
  }

  @Get('notice')
  async notice(@Req() req: Request, @Res() res: Response): Promise<void> {
    const projectId = await this.publishedProject(req);
    const project = projectId
      ? await this.projects.findOne({
          where: { id: projectId },
          select: { id: true, closedNotice: true },
        })
      : null;
    const notice = project?.closedNotice;
    res.setHeader('Cache-Control', 'public, max-age=60');
    if (!notice || Date.parse(notice.until) <= Date.now()) {
      res.status(204).end();
      return;
    }
    res.status(200).json({ message: notice.message, until: notice.until });
  }

  private async publishedProject(req: Request): Promise<string | null> {
    const host = req.headers.host;
    const resolved = host ? await this.hostResolver.resolve(host) : null;
    return resolved && resolved.status === 'PUBLISHED' ? resolved.projectId : null;
  }

  private async visitor(req: Request): Promise<Visitor | null> {
    const ua = req.headers['user-agent'];
    if (!isCountedAgent(ua)) {
      return null;
    }
    const projectId = await this.publishedProject(req);
    return projectId
      ? { projectId, ip: req.ip ?? req.socket.remoteAddress ?? 'unknown', ua }
      : null;
  }
}
