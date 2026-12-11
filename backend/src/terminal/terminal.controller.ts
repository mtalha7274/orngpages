import type { TerminalOpenResponse, TerminalStatusResponse } from '@repo/shared';
import {
  All,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentProject } from '../auth/current-project.decorator';
import { CurrentUser, type CurrentUserPayload } from '../auth/current-user.decorator';
import { NoImpersonation } from '../auth/no-impersonation.decorator';
import { ProjectAccessGuard } from '../auth/project-access.guard';
import { Public } from '../auth/public.decorator';
import { TokenService } from '../auth/token.service';
import { AppConfigService } from '../config/app-config.service';
import type { ProjectEntity } from '../database/entities';
import { TERMINAL_COOKIE, TerminalAccess, terminalPath } from './terminal-access';
import { proxyHttp, readCookie, terminalPageHeaders } from './terminal-proxy';
import { TerminalStartError } from './terminal-sessions';
import { TerminalService } from './terminal.service';

/**
 * OPEN-SOURCE-PLAN OS5.2: the Terminal's HTTP side. The dashboard (signed in) opens or stops a project's terminal and
 * gets a one-time link for its iframe; the iframe's page and its assets are proxied to ttyd after the terminal cookie
 * is checked. Every route answers 404 unless the install has the Terminal (`terminalEnabled`).
 */
@Controller('projects/:projectId/terminal')
export class TerminalController {
  constructor(
    private readonly terminal: TerminalService,
    private readonly access: TerminalAccess,
    private readonly tokens: TokenService,
    private readonly config: AppConfigService,
  ) {}

  private assertEnabled(): void {
    if (!this.terminal.enabled) throw new NotFoundException();
  }

  /** Starts (or reuses) the project's terminal: the folder is written and watched, ttyd listens on loopback. */
  @Post()
  @HttpCode(200)
  @UseGuards(ProjectAccessGuard)
  @NoImpersonation()
  async open(
    @CurrentProject() project: ProjectEntity,
    @CurrentUser() user: CurrentUserPayload,
    @Headers('authorization') authorization: string | undefined,
  ): Promise<TerminalOpenResponse> {
    this.assertEnabled();
    // The access token's session: the terminal lasts only as long as it does.
    const sid = this.sessionId(authorization);
    try {
      const session = await this.terminal.start(project.id, user.id);
      const ticket = this.access.issueTicket({ userId: user.id, sid }, project.id);
      return {
        url: `${terminalPath(project.id)}/open?ticket=${encodeURIComponent(ticket)}`,
        folder: session.folder,
        status: session.sync.status,
      };
    } catch (error) {
      if (error instanceof TerminalStartError) {
        throw new ServiceUnavailableException({ code: error.code, message: error.message });
      }
      throw error;
    }
  }

  /** Whether the terminal runs, its folder, and the folder's last save (the panel polls this). */
  @Get()
  @UseGuards(ProjectAccessGuard)
  async status(@CurrentProject() project: ProjectEntity): Promise<TerminalStatusResponse> {
    this.assertEnabled();
    const session = this.terminal.sessions.get(project.id);
    return {
      running: session !== null,
      folder: session?.folder ?? (await this.terminal.folderFor(project.id)),
      status: session?.sync.status ?? null,
    };
  }

  /** Stops the terminal (its shell and whatever runs in it). The folder stays. */
  @Delete()
  @HttpCode(204)
  @UseGuards(ProjectAccessGuard)
  async stop(@CurrentProject() project: ProjectEntity): Promise<void> {
    this.assertEnabled();
    await this.terminal.sessions.stop(project.id);
  }

  /** The iframe's first request: the one-time ticket becomes the terminal cookie, then the terminal page. */
  @Public()
  @Get('open')
  async redeem(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query('ticket') ticket: string | undefined,
    @Res() res: Response,
  ): Promise<void> {
    this.assertEnabled();
    const granted = ticket ? await this.access.redeemTicket(ticket, projectId) : null;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (!granted) {
      res
        .status(401)
        .type('text/plain')
        .send('This link has expired. Reopen the terminal from the builder.');
      return;
    }
    res.cookie(TERMINAL_COOKIE, granted.cookie, this.access.cookieOptions(projectId));
    res.redirect(303, `${terminalPath(projectId)}/tty/`);
  }

  /** ttyd's page, `/token` and assets, for the owner whose terminal cookie still grants this project. */
  @Public()
  @All(['tty', 'tty/*path'])
  async proxy(
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    this.assertEnabled();
    const owner = await this.access.verify(
      readCookie(req.headers.cookie, TERMINAL_COOKIE),
      projectId,
    );
    if (!owner) {
      res
        .status(401)
        .type('text/plain')
        .send('Sign in again, then reopen the terminal from the builder.');
      return;
    }
    const session = this.terminal.sessions.get(projectId);
    if (!session || session.userId !== owner.userId) {
      res.status(503).type('text/plain').send('The terminal stopped. Reopen it from the builder.');
      return;
    }
    // Express resolved the URL against the global prefix: ttyd gets it as the browser sent it.
    req.url = req.originalUrl;
    const { APP_URL } = this.config.get('core');
    proxyHttp(req, res, session, terminalPageHeaders([new URL(APP_URL).origin]), () =>
      this.terminal.sessions.touch(projectId),
    );
  }

  private sessionId(authorization: string | undefined): string {
    try {
      const token = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
      return this.tokens.verifyAccessToken(token).sid;
    } catch {
      throw new UnauthorizedException();
    }
  }
}
