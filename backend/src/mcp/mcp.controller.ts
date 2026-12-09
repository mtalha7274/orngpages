import { All, Controller, ForbiddenException, Req, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import { AppConfigService } from '../config/app-config.service';
import { McpEnabledGuard } from './mcp-enabled.guard';
import { type McpRequest, McpTokenGuard } from './mcp-token.guard';
import { mcpUrls } from './mcp-urls';
import { serveMcp } from './server/http-adapter';
import { McpServerFactory } from './server/mcp-server.factory';

/**
 * MCP-SERVER-PLAN 4.3: the MCP endpoint, `<APP_URL>/mcp`, outside the `api/v1` prefix. Not behind the session guard:
 * it takes our MCP access tokens only (`McpTokenGuard`). Stateless: POST only (GET and DELETE answer 405).
 */
// MC12.4: Claude's and ChatGPT's servers call for all their users from a few addresses, so the global per-IP limit
// would throttle every user together; tools have their own limits per connection and per account (runTool).
@SkipThrottle()
@Public()
@UseGuards(McpEnabledGuard, McpTokenGuard)
@Controller('mcp')
export class McpController {
  constructor(
    private readonly factory: McpServerFactory,
    private readonly config: AppConfigService,
  ) {}

  @All()
  async handle(@Req() req: McpRequest, @Res() res: Response): Promise<void> {
    const urls = mcpUrls(this.config);
    const origin = new URL(urls.issuer).origin;
    // DNS rebinding guard the spec asks for: a browser page on another origin never gets an answer.
    if (req.headers.origin && req.headers.origin !== origin) {
      throw new ForbiddenException({
        code: 'BAD_ORIGIN',
        message: 'Requests from other sites are refused.',
      });
    }
    await serveMcp(this.factory.http(), req, res, req.mcpAuth!, origin, urls.resourceMetadata);
  }
}
