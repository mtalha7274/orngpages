import type { McpScope } from '@repo/shared/mcp';

/** MCP-SERVER-PLAN 5: the error codes a tool answers with (as a tool error, `isError: true`). */
export type McpErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN_SCOPE'
  /** TEAMS-PLAN TM1.2: a project shared with this account, without the right the tool needs. */
  | 'FORBIDDEN_RIGHT'
  | 'PLAN_REQUIRED'
  | 'CONFLICT'
  | 'BUILD_FAILED'
  | 'EDIT_FAILED'
  | 'NOTHING_CHANGED'
  | 'PROJECT_BUSY'
  | 'RATE_LIMITED'
  | 'NOT_AVAILABLE'
  | 'PUBLISH_REFUSED'
  | 'OUT_OF_CREDITS'
  | 'BAD_INPUT'
  | 'PROJECT_LIMIT';

export class McpToolError extends Error {
  constructor(
    readonly code: McpErrorCode,
    message: string,
    readonly hint?: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/**
 * A permission this connection lacks. `scope` is the one to ask the owner for, which isn't always the tool's own: a
 * `projects:read` tool on live visitor data needs `contacts:read` (MC12.5's step-up names it).
 */
export class McpScopeError extends McpToolError {
  constructor(
    readonly scope: McpScope,
    message: string,
    hint: string,
  ) {
    super('FORBIDDEN_SCOPE', message, hint);
  }
}

/** One message for every project the caller can't reach: missing, deleted, someone else's or not in the grant. */
export function projectNotFound(): McpToolError {
  return new McpToolError(
    'NOT_FOUND',
    'No project with that id is in this connection.',
    'Call list_projects for the ids you can use. The owner can add projects in Connected apps.',
  );
}
