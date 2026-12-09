import { Readable } from 'node:stream';
import type { McpHttpHandler } from '@modelcontextprotocol/server';
import type { Request as ExpressRequest, Response as ExpressResponse } from 'express';
import type { McpAuth } from '../oauth/oauth.service';

/** Headers that belong to the hop, not to the MCP exchange. */
const SKIP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-length',
  'host',
]);

/**
 * MCP-SERVER-PLAN 4.3: serves one Express request through the SDK's fetch-shaped handler, with our verified grant as
 * its `authInfo`. Streams the answer back (JSON, or one SSE stream for that request).
 */
export async function serveMcp(
  handler: McpHttpHandler,
  req: ExpressRequest,
  res: ExpressResponse,
  auth: McpAuth,
  origin: string,
  resourceMetadataUrl: string,
): Promise<void> {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (value === undefined || SKIP_HEADERS.has(name)) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  const controller = new AbortController();
  res.on('close', () => controller.abort());
  const hasBody = req.method === 'POST';
  const request = new Request(`${origin}${req.originalUrl}`, {
    method: req.method,
    headers,
    signal: controller.signal,
    ...(hasBody ? { body: JSON.stringify(req.body ?? null) } : {}),
  });
  const response = await handler.fetch(request, {
    authInfo: {
      token: '',
      clientId: auth.grantId,
      scopes: auth.scopes,
      resourceMetadataUrl,
      extra: { mcpAuth: auth },
    },
    ...(hasBody ? { parsedBody: req.body } : {}),
  });
  res.status(response.status);
  response.headers.forEach((value, name) => {
    if (!SKIP_HEADERS.has(name)) res.setHeader(name, value);
  });
  if (!response.body) {
    res.end();
    return;
  }
  Readable.fromWeb(response.body).pipe(res);
}
