import { HttpException } from '@nestjs/common';
import type { ProjectRight } from '@repo/shared';
import type { ToolContext, ToolResult } from '../../chat/tools/agent-tool.interface';
import type { ProjectEntity } from '../../database/entities';
import type { McpAuth } from '../oauth/oauth.service';
import { type McpErrorCode, McpToolError } from './mcp-error';

/**
 * MCP-FIRST-PLAN MF6: an MCP tool that does what one of our agent's tools does runs that tool's own code, so the two
 * can't drift. The agent tool is made by hand (`new`), never registered as a provider here: the agent's tool registry
 * discovers providers, and a second instance would break it. The agent's tools, prompts and results are unchanged.
 */
export function agentToolContext(
  ctx: {
    auth: Pick<McpAuth, 'userId' | 'grantId'>;
    /** TEAMS-PLAN TM1.2: a shared project's person's rights, which the agent's tools check too; null for the owner. */
    rights?: ReadonlySet<ProjectRight> | null;
  },
  project: ProjectEntity,
): ToolContext {
  const { auth } = ctx;
  return {
    ...(ctx.rights ? { rights: ctx.rights } : {}),
    user: { id: auth.userId, email: '' },
    project,
    // Not a run: an outside app's call. Kept recognisable wherever a tool notes it (verify_project's evidence).
    runId: `mcp:${auth.grantId}`,
    toolCallId: `mcp:${auth.grantId}`,
    clientTimezone: 'UTC',
    sectionRefs: [],
    explicitPublishIntent: false,
  };
}

/** The agent's failure codes, as the MCP server's (MCP-SERVER-PLAN 5); anything else is a refused change. */
const CODES: Record<string, McpErrorCode> = {
  INVALID: 'BAD_INPUT',
  INVALID_INPUT: 'BAD_INPUT',
  INVALID_JOURNEYS: 'BAD_INPUT',
  BAD_PATTERN: 'BAD_INPUT',
  TOO_MANY: 'BAD_INPUT',
  NOT_FOUND: 'NOT_FOUND',
  NO_APP: 'NOT_FOUND',
  NO_COLLECTION: 'NOT_FOUND',
  NO_STORE: 'NOT_FOUND',
  NOT_CONNECTED: 'NOT_FOUND',
  LIMIT: 'PLAN_REQUIRED',
  CAPABILITY_UNAVAILABLE: 'PLAN_REQUIRED',
  BUILT_IN_BACKEND_OFF: 'NOT_AVAILABLE',
  NO_CHANGE: 'NOTHING_CHANGED',
  NOT_AVAILABLE: 'NOT_AVAILABLE',
  // The code store's own refusals keep their names.
  BUILD_FAILED: 'BUILD_FAILED',
  CONFLICT: 'CONFLICT',
  EDIT_FAILED: 'EDIT_FAILED',
  NOTHING_CHANGED: 'NOTHING_CHANGED',
  PROJECT_BUSY: 'PROJECT_BUSY',
  RATE_LIMITED: 'RATE_LIMITED',
};

/**
 * An agent tool's result as an MCP result: `ok` dropped on success; a failure thrown as the matching tool error, with
 * the agent's own code kept as `reason`. `hints` replaces a hint that names an agent-only tool.
 */
export function fromAgentResult(
  result: ToolResult,
  hints: Partial<Record<string, string>> = {},
): Record<string, unknown> {
  if (!result.ok) {
    const { code, message, hint } = result.error;
    throw new McpToolError(CODES[code] ?? 'EDIT_FAILED', message, hints[code] ?? hint, {
      reason: code,
    });
  }
  const { ok: _ok, ...rest } = result;
  return rest;
}

/** The status of a refusal from a dashboard service, as the MCP server's code. */
function codeForStatus(status: number): McpErrorCode {
  if (status === 402 || status === 403) return 'PLAN_REQUIRED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 429) return 'RATE_LIMITED';
  return 'BAD_INPUT';
}

/**
 * Runs a dashboard service call for a tool: its refusals (a 4xx `HttpException`, like an invalid domain or a plan
 * limit) come back as tool errors with the service's own message, so the app can tell the owner. Others are thrown.
 */
export async function asToolError<T>(work: () => Promise<T>, hint?: string): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof HttpException) || error.getStatus() >= 500) throw error;
    const response = error.getResponse();
    const body =
      typeof response === 'object' && response !== null
        ? (response as Record<string, unknown>)
        : {};
    const message =
      typeof body.message === 'string'
        ? body.message
        : typeof response === 'string'
          ? response
          : error.message;
    throw new McpToolError(
      codeForStatus(error.getStatus()),
      message,
      hint,
      typeof body.code === 'string' ? { reason: body.code } : undefined,
    );
  }
}
