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

/**
 * OpenAI's app review (2026-12-10, guideline 4.2): no tool takes or asks for a key. A connected app sends the owner
 * here, the project's Secrets page in the dashboard, to add one themselves.
 */
export function secretsPageUrl(config: AppConfigService, projectId: string): string {
  return `${mcpUrls(config).issuer}/projects/${projectId}/secrets`;
}

/** EXTERNAL-BACKEND-PLAN: where the owner says yes to a change, sees their checklist and manages the connection. */
export function backendPageUrl(config: AppConfigService, projectId: string): string {
  return `${mcpUrls(config).issuer}/projects/${projectId}/integrations/supabase`;
}

/**
 * EB5: starts connecting Supabase from an AI app. It holds no token: the page works only for the project's owner,
 * signed in, so a link that reaches someone else connects nothing.
 */
export function backendConnectUrl(config: AppConfigService, projectId: string): string {
  return `${mcpUrls(config).issuer}/connect/supabase?project=${projectId}`;
}
