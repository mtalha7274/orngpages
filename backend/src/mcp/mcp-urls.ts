import type { AppConfigService } from '../config/app-config.service';

/**
 * MCP-SERVER-PLAN 4.1: the addresses an MCP client sees. The MCP endpoint (the protected resource) is `<APP_URL>/mcp`
 * and the authorization server is `APP_URL` itself, so its metadata sits at the host's root `/.well-known/`.
 */
export interface McpUrls {
  /** The issuer: the app's origin, no trailing slash. */
  issuer: string;
  /** The MCP endpoint and the tokens' audience (RFC 8707 resource). */
  resource: string;
  /** Protected resource metadata (RFC 9728), path-inserted form. */
  resourceMetadata: string;
}

export function mcpUrls(config: AppConfigService): McpUrls {
  const issuer = config.get('core').APP_URL.replace(/\/+$/, '');
  return {
    issuer,
    resource: `${issuer}/mcp`,
    resourceMetadata: `${issuer}/.well-known/oauth-protected-resource/mcp`,
  };
}
