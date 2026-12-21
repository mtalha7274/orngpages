import type { AddressInfo } from 'node:net';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import type { INestApplication } from '@nestjs/common';

/** The test app on a real port (the official client speaks HTTP, not supertest). Listens once. */
export async function mcpUrlFor(app: INestApplication): Promise<URL> {
  const server = app.getHttpServer() as {
    listening: boolean;
    address(): AddressInfo | string | null;
  };
  if (!server.listening) await app.listen(0, '127.0.0.1');
  const address = server.address() as AddressInfo;
  return new URL(`http://127.0.0.1:${address.port}/mcp`);
}

/**
 * MCP-SERVER-PLAN 9.4: the official MCP client over Streamable HTTP with a bearer token. `era` 'legacy' is a
 * 2025-era client (initialize); 'modern' is pinned to 2026-07-28.
 */
export async function mcpClient(
  app: INestApplication,
  token: string,
  era: 'legacy' | 'modern' = 'modern',
  /** EXTERNAL-BACKEND-PLAN EB5.3: an app that opens pages for its owner, and what the owner says to each. */
  openPage?: (page: { url: string; message: string }) => 'accept' | 'decline' | 'cancel',
): Promise<Client> {
  const url = await mcpUrlFor(app);
  const client = new Client(
    { name: 'orngpages-tests', version: '1.0.0' },
    {
      ...(era === 'modern' ? { versionNegotiation: { mode: { pin: '2026-07-28' } } } : {}),
      ...(openPage ? { capabilities: { elicitation: { url: {} } } } : {}),
    },
  );
  if (openPage) {
    client.setRequestHandler('elicitation/create', (request) => {
      const page = request.params as { url: string; message: string };
      return { action: openPage({ url: page.url, message: page.message }) };
    });
  }
  const transport = new StreamableHTTPClientTransport(url, {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return client;
}

/** A tool call's JSON answer (`structuredContent`, or the error body of a tool error). */
export async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<{
  isError: boolean;
  body: Record<string, unknown>;
  /** MF4 5.4: the owner's hint, a text block after the result (unread messages, a note due, a reminder). */
  hint: Record<string, unknown>;
}> {
  const result = (await client.callTool({ name, arguments: args })) as {
    isError?: boolean;
    structuredContent?: Record<string, unknown>;
    content?: { type: string; text?: string }[];
  };
  const text = result.content?.find((part) => part.type === 'text')?.text;
  return {
    isError: result.isError === true,
    body: result.structuredContent ?? parseText(text),
    hint: ownerHint(result.content ?? []),
  };
}

/** The hint block: a later text block holding `owner`, `compactionDue` or `reminder`. */
function ownerHint(content: { type: string; text?: string }[]): Record<string, unknown> {
  for (const part of content.slice(1)) {
    const parsed = part.type === 'text' ? parseText(part.text) : {};
    if ('owner' in parsed || 'compactionDue' in parsed || 'reminder' in parsed) return parsed;
  }
  return {};
}

/** Our tool errors are JSON; the SDK's own input validation answers in plain text (as BAD_INPUT here). */
function parseText(text: string | undefined): Record<string, unknown> {
  if (!text) return {};
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { error: { code: 'BAD_INPUT', message: text } };
  }
}
