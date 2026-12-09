import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { AppConfigService } from '../config/app-config.service';
import { bearerChallenge } from './mcp-challenge';
import { mcpUrls } from './mcp-urls';
import { type McpAuth, McpOAuthService } from './oauth/oauth.service';

export interface McpRequest extends Request {
  mcpAuth?: McpAuth;
}

/**
 * MCP-SERVER-PLAN 4.3: the MCP endpoint takes our MCP access tokens only (never session JWTs, never other servers'
 * tokens). No token or a bad one: 401 with the challenge that starts a client's sign-in.
 */
@Injectable()
export class McpTokenGuard implements CanActivate {
  constructor(
    private readonly oauth: McpOAuthService,
    private readonly config: AppConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<McpRequest>();
    const header = req.headers.authorization ?? '';
    const match = /^Bearer ([^\s]+)$/i.exec(header);
    const auth = match ? await this.oauth.verifyAccessToken(match[1]) : null;
    if (auth) {
      req.mcpAuth = auth;
      return true;
    }
    // The challenge goes on the response; the exception filter writes the 401 body.
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader(
        'WWW-Authenticate',
        bearerChallenge(mcpUrls(this.config), match ? 'invalid_token' : undefined),
      );
    throw new UnauthorizedException({
      error: match ? 'invalid_token' : 'invalid_request',
      error_description: match
        ? 'This token is expired or was revoked. Sign in again.'
        : 'Sign in to connect this app.',
    });
  }
}
