import { PRODUCT_NAME } from '@repo/shared';
import { MCP_DEFAULT_SCOPES, type McpScope } from '@repo/shared/mcp';
import type { McpUrls } from './mcp-urls';

/**
 * MCP-SERVER-PLAN 4.3: the `WWW-Authenticate` value of a 401 (no token, or an invalid one) or a 403 (a scope it lacks).
 * Clients start sign-in only from a 401 that points at the protected resource metadata.
 */
export function bearerChallenge(
  urls: McpUrls,
  error?: 'invalid_token' | 'insufficient_scope',
  scopes: readonly McpScope[] = MCP_DEFAULT_SCOPES,
  description?: string,
): string {
  const parts = [
    `realm="${PRODUCT_NAME}"`,
    `resource_metadata="${urls.resourceMetadata}"`,
    `scope="${scopes.join(' ')}"`,
  ];
  if (error) parts.push(`error="${error}"`);
  // MC12.5: ChatGPT needs `error_description` beside `error`. Quotes and backslashes can't appear in it.
  if (description) parts.push(`error_description="${description.replaceAll(/["\\]/g, '')}"`);
  return `Bearer ${parts.join(', ')}`;
}
