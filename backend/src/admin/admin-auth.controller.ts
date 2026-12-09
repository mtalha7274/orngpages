import type { AdminMe, AdminMeta } from '@repo/shared/admin';
import { Body, Controller, Get, HttpCode, Post, Req, Res, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { Public } from '../auth/public.decorator';
import { AdminAuditService } from './admin-audit.service';
import { ClientIp } from './admin-route.decorator';
import { ADMIN_COOKIE_NAME, AdminSessionService } from './admin-session.service';
import { AdminGuard, type AdminRequest } from './admin.guard';
import { AdminReportsService } from './admin-reports.service';
import { AdminLoginRequestDto } from './dto';

/** ADMIN-PLAN A1.2: the team's sign-in, and which environment this dashboard is looking at. */
@Public()
@Controller('admin')
export class AdminAuthController {
  constructor(
    private readonly sessions: AdminSessionService,
    private readonly audit: AdminAuditService,
    private readonly reports: AdminReportsService,
  ) {}

  /** 5 tries a minute per IP. */
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('login')
  @HttpCode(200)
  async login(
    @Body() body: AdminLoginRequestDto,
    @ClientIp() ip: string | null,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminMe> {
    const { token, me } = await this.sessions.login(body.email, body.password);
    res.cookie(ADMIN_COOKIE_NAME, token, this.sessions.cookieOptions());
    await this.audit.record({ action: 'admin.login', targetType: 'admin', ip });
    return me;
  }

  @Post('logout')
  @HttpCode(204)
  logout(@Res({ passthrough: true }) res: Response): void {
    res.clearCookie(ADMIN_COOKIE_NAME, { path: this.sessions.cookieOptions().path });
  }

  @UseGuards(AdminGuard)
  @Get('me')
  me(@Req() req: AdminRequest): AdminMe {
    return this.sessions.meFrom({ sub: 'admin', email: req.admin!.email, exp: req.admin!.exp });
  }

  @UseGuards(AdminGuard)
  @Get('meta')
  meta(): AdminMeta {
    return this.reports.meta();
  }
}
