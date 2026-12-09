/**
 * The API's global prefix and the paths served outside it. One list for `main.ts` and the integration tests' app, so
 * they can't drift: the App API (`/_api/v1`), and MCP-SERVER-PLAN 4.1's MCP endpoint and root discovery documents.
 */
export const API_PREFIX = 'api/v1';
export const API_PREFIX_EXCLUDE = ['_api/v1/{*path}', 'mcp', '.well-known/{*path}'];
