import { http, HttpResponse } from 'msw';

/** MCP-FIRST-PLAN MF3: no connected apps yet, and opening the connect card is remembered. Tests override these. */
export const mcpConnectHandlers = [
  http.get('*/api/v1/mcp-connections', () => HttpResponse.json({ connections: [] })),
  http.post('*/api/v1/mcp-connections/connecting', () => new HttpResponse(null, { status: 204 })),
  http.put('*/api/v1/mcp-connections/request', () => new HttpResponse(null, { status: 204 })),
];
