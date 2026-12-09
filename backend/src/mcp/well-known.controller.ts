import { PRODUCT_NAME } from '@repo/shared';
import { MCP_DEFAULT_SCOPES, MCP_SCOPE_IDS } from '@repo/shared/mcp';
import { Controller, Get, Header, NotFoundException, UseGuards } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/public.decorator';
import { AppConfigService } from '../config/app-config.service';
import { McpEnabledGuard } from './mcp-enabled.guard';
import { mcpUrls } from './mcp-urls';

/**
 * MCP-SERVER-PLAN 4.1: discovery documents at the host's root, outside the `api/v1` prefix. Protected resource
 * metadata (RFC 9728) is served at the path-inserted URI for `/mcp` and at the root; clients try both.
 */
// MC12.4: fetched by hosts' servers for every connection (shared addresses); static and cheap.
@SkipThrottle()
@Public()
@UseGuards(McpEnabledGuard)
@Controller('.well-known')
export class WellKnownController {
  constructor(private readonly config: AppConfigService) {}

  @Get(['oauth-protected-resource', 'oauth-protected-resource/mcp'])
  @Header('Cache-Control', 'public, max-age=3600')
  protectedResource() {
    const urls = mcpUrls(this.config);
    return {
      resource: urls.resource,
      authorization_servers: [urls.issuer],
      scopes_supported: MCP_DEFAULT_SCOPES,
      bearer_methods_supported: ['header'],
      resource_name: PRODUCT_NAME,
    };
  }

  /** MC14.6: ChatGPT's domain check for an app submission, the token from OpenAI's form as plain text. */
  @Get('openai-apps-challenge')
  @Header('Content-Type', 'text/plain; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  openAiAppsChallenge(): string {
    const token = this.config.get('core').OPENAI_APPS_CHALLENGE;
    if (!token) throw new NotFoundException();
    return token;
  }

  /** Authorization server metadata (RFC 8414) at the issuer's root, the URL every MCP client tries first. */
  @Get('oauth-authorization-server')
  @Header('Cache-Control', 'public, max-age=3600')
  authorizationServer() {
    const { issuer } = mcpUrls(this.config);
    const oauth = `${issuer}/api/v1/oauth`;
    return {
      issuer,
      authorization_endpoint: `${oauth}/authorize`,
      token_endpoint: `${oauth}/token`,
      registration_endpoint: `${oauth}/register`,
      revocation_endpoint: `${oauth}/revoke`,
      // offline_access is here (not in the resource's scopes) so clients ask for refresh tokens, which we always give.
      scopes_supported: [...MCP_SCOPE_IDS, 'offline_access'],
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      service_documentation: `${issuer}/help/connect-ai-tools`,
    };
  }
}
