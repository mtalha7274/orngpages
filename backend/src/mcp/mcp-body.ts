import type { INestApplication } from '@nestjs/common';
import { json, type Request, type Response } from 'express';

/** MCP-SERVER-PLAN 4.3, 6.1: a file is at most 200 KB and a batch of changes at most 1 MB; the API's default is 100 KB. */
export const MCP_BODY_LIMIT = '1mb';

/**
 * The `/mcp` endpoint's JSON parser, ahead of Nest's own (it skips a body already parsed). Over the limit: a JSON-RPC
 * error the client can show. Used by `main.ts` and the integration tests' app alike.
 */
export function applyMcpBodyParser(app: INestApplication): void {
  const parser = json({ limit: MCP_BODY_LIMIT, type: ['application/json', 'application/*+json'] });
  app.use('/mcp', function mcpJson(req: Request, res: Response, next: (error?: unknown) => void) {
    parser(req, res, (error?: unknown) => {
      if ((error as { type?: string } | undefined)?.type === 'entity.too.large') {
        res.status(413).json({
          jsonrpc: '2.0',
          id: null,
          error: {
            code: -32600,
            message: `The request is over ${MCP_BODY_LIMIT}. Send fewer or smaller files.`,
          },
        });
        return;
      }
      next(error);
    });
  });
}
