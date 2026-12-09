import { PRODUCT_NAME } from '@repo/shared';
import {
  McpConsentDecisionSchema,
  type McpConsentResult,
  type McpConsentView,
} from '@repo/shared/mcp';
import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { CurrentUser, type CurrentUserPayload } from '../../auth/current-user.decorator';
import { NoImpersonation } from '../../auth/no-impersonation.decorator';
import { Public } from '../../auth/public.decorator';
import { rateLimitKey } from '../../common/rate-limit-key';
import { McpEnabledGuard } from '../mcp-enabled.guard';
import { McpRateLimiter } from '../mcp-rate-limiter';
import { OAuthClientsService } from './oauth-clients.service';
import { OAuthError } from './oauth-error';
import { McpOAuthService } from './oauth.service';

/** MC12.4: a ceiling per client id across all its users. */
const TOKENS_PER_CLIENT_MINUTE = 3_000;

function escapeHtml(text: string): string {
  return text.replaceAll(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** A plain page for a request we can't send back (unknown app, wrong return address): never a redirect. */
function errorPage(res: Response, status: number, message: string): void {
  res
    .status(status)
    .setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'")
    .setHeader('Cache-Control', 'no-store')
    .type('html')
    .send(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(PRODUCT_NAME)}</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.25rem">This app can't connect</h1><p>${escapeHtml(message)}</p><p>Go back to the app and connect it again.</p></body></html>`,
    );
}

function oauthFailure(res: Response, error: unknown): void {
  if (error instanceof OAuthError) {
    res.status(error.status).setHeader('Cache-Control', 'no-store').json(error.toJSON());
    return;
  }
  throw error;
}

/**
 * MCP-SERVER-PLAN 4.2: the authorization server's endpoints under `/api/v1/oauth`. Public (they're the apps' side of
 * the flow), except the consent API, which is the signed-in owner's.
 */
@UseGuards(McpEnabledGuard)
@Controller('oauth')
export class McpOAuthController {
  constructor(
    private readonly oauth: McpOAuthService,
    private readonly clients: OAuthClientsService,
    private readonly limiter: McpRateLimiter,
  ) {}

  // MC12.4: hosts' servers share addresses; this route has its own limit.
  @SkipThrottle()
  @Public()
  @Get('authorize')
  async authorize(
    @Query() query: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (await this.limiter.hit(`authorize:${rateLimitKey(req.ip)}`, 30, 60)) {
      errorPage(res, 429, 'Too many tries in a minute. Wait a moment.');
      return;
    }
    try {
      const { redirect } = await this.oauth.authorize(query);
      res.redirect(302, redirect);
    } catch (error) {
      if (error instanceof OAuthError) {
        errorPage(res, 400, error.description);
        return;
      }
      throw error;
    }
  }

  // MC12.4: hosts' servers share addresses; this route has its own limit.
  @SkipThrottle()
  @Public()
  @Post('token')
  @HttpCode(200)
  async token(@Body() body: Record<string, unknown>, @Res() res: Response): Promise<void> {
    // MC12.4: one client id is shared by every Claude or ChatGPT user, so this is only a ceiling against abuse; the
    // real limit is per connection (McpOAuthService.limitPerGrant).
    const clientKey = typeof body?.client_id === 'string' ? body.client_id.slice(0, 200) : 'none';
    const wait = await this.limiter.hit(`token:${clientKey}`, TOKENS_PER_CLIENT_MINUTE, 60);
    if (wait) {
      res.setHeader('Retry-After', String(wait));
      oauthFailure(
        res,
        new OAuthError('slow_down', 'Too many token requests. Wait a moment.', 429),
      );
      return;
    }
    try {
      const tokens = await this.oauth.token(body ?? {});
      res.setHeader('Cache-Control', 'no-store').setHeader('Pragma', 'no-cache').json(tokens);
    } catch (error) {
      oauthFailure(res, error);
    }
  }

  // MC12.4: hosts' servers share addresses; this route has its own limit.
  @SkipThrottle()
  @Public()
  @Post('register')
  async register(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    if (await this.limiter.hit(`register:${rateLimitKey(req.ip)}`, 10, 3600)) {
      oauthFailure(
        res,
        new OAuthError('slow_down', 'Too many registrations from here. Try later.', 429),
      );
      return;
    }
    try {
      const client = await this.clients.register(body ?? {});
      res
        .status(201)
        .setHeader('Cache-Control', 'no-store')
        .json({
          client_id: client.clientId,
          client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
          client_name: client.name,
          redirect_uris: client.redirectUris,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
          ...(client.logoUri ? { logo_uri: client.logoUri } : {}),
          ...(client.clientUri ? { client_uri: client.clientUri } : {}),
        });
    } catch (error) {
      oauthFailure(res, error);
    }
  }

  // MC12.4: hosts' servers share addresses; this route has its own limit.
  @SkipThrottle()
  @Public()
  @Post('revoke')
  @HttpCode(200)
  async revoke(@Body() body: Record<string, unknown>): Promise<Record<string, never>> {
    await this.oauth.revoke(body?.token);
    return {};
  }

  /** The dashboard's consent page reads the pending request (the signed-in owner only). */
  @Get('consent/:requestId')
  consentView(
    @Param('requestId') requestId: string,
    @CurrentUser() user: CurrentUserPayload,
  ): Promise<McpConsentView> {
    return this.oauth.consentView(requestId, user.id);
  }

  /** Allow or Deny. Our team signed in as the owner can't approve for them. */
  @NoImpersonation()
  @Post('consent/:requestId')
  @HttpCode(200)
  async decide(
    @Param('requestId') requestId: string,
    @CurrentUser() user: CurrentUserPayload,
    @Body() body: unknown,
    @Res() res: Response,
  ): Promise<void> {
    const parsed = McpConsentDecisionSchema.safeParse(body);
    if (!parsed.success) {
      res.status(400).json({ code: 'BAD_INPUT', message: 'That answer was not understood.' });
      return;
    }
    try {
      const result: McpConsentResult = await this.oauth.decide(requestId, user.id, parsed.data);
      res.json(result);
    } catch (error) {
      if (error instanceof OAuthError) {
        res
          .status(error.status === 400 ? 422 : error.status)
          .json({ code: error.code, message: error.description });
        return;
      }
      throw error;
    }
  }
}
