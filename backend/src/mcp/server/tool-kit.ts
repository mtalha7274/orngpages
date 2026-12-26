import { randomBytes } from 'node:crypto';
import type { AccountFeature, ProjectPart, ProjectRight, ServerEvent } from '@repo/shared';
import { MCP_SCOPES, type McpScope, type OwnerHint } from '@repo/shared/mcp';
import { inputResponse } from '@modelcontextprotocol/server';
import { Logger } from '@nestjs/common';
import { z } from 'zod';
import type { McpAuditService } from '../mcp-audit.service';
import type { McpRateLimiter } from '../mcp-rate-limiter';
import type { McpAuth } from '../oauth/oauth.service';
import type { McpLogHook } from './log-bridge';
import { McpScopeError, McpToolError } from './mcp-error';

/** MCP-SERVER-PLAN 5: every tool sets all four hints explicitly (ChatGPT's app review requires it). */
export interface McpToolHints {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
}

export const READ_ONLY: McpToolHints = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** A tool's own limit on top of the general one (MCP-SERVER-PLAN 6.2). */
export interface McpToolLimit {
  perGrant: number;
  perUser: number;
  windowSeconds: number;
}

export interface McpCallContext {
  auth: McpAuth;
  /** Set by a tool once it resolved its project, for the audit row. */
  projectId: string | null;
  /** TEAMS-PLAN TM1.2: the resolved project's owner, whose screens (and members') hear the call's effects. */
  ownerId: string | null;
  /** TEAMS-PLAN TM1.2: the rights of someone the project is shared with; null for the owner (every right). */
  rights: ReadonlySet<ProjectRight> | null;
  /** The right the tool needs on a shared project (`McpToolDef.right`). */
  right: ProjectRight | null;
  /** EXTERNAL-BACKEND-PLAN EB5.3: whether the app can open a page for the owner, and what they said when it asked. */
  pages: McpPages;
  /** EB9.1: set when our own chat makes the call, in a run (`agent/shared-tools`). Null for an outside app. */
  chat: ChatCall | null;
}

/**
 * EXTERNAL-BACKEND-PLAN EB9.1: our own chat runs these same tools. It has no connection (`auth.grantId` is the run's
 * id, which no grant has, so it can't be mistaken for one) and shows the owner cards where an app gets links.
 */
export interface ChatCall {
  runId: string;
  /** The owner tapped yes on what Supabase bills them for a new project. It counts for this run only. */
  agreedToCost: boolean;
  signal?: AbortSignal;
}

/**
 * URL elicitation: the app asks the owner "open this page?" and opens it in their browser. Only a 2026-07-28 app says
 * in its call that it can; an older one gets the link in the answer, like every app that can't.
 */
export interface McpPages {
  canAsk: boolean;
  answer: 'accept' | 'decline' | 'cancel' | null;
}
export const NO_PAGES: McpPages = { canAsk: false, answer: null };
export const PAGE_KEY = 'page';

/** Read from the SDK's request context (`ctx.mcpReq`). */
export function pagesOf(request: {
  envelope?: Record<string, unknown>;
  inputResponses?: Record<string, unknown>;
}): McpPages {
  const can = request.envelope?.['io.modelcontextprotocol/clientCapabilities'] as
    { elicitation?: { url?: unknown } } | undefined;
  const said = inputResponse(request.inputResponses, PAGE_KEY);
  return {
    canAsk: Boolean(can?.elicitation?.url),
    answer: said.kind === 'elicit' ? said.action : null,
  };
}

/**
 * MCP-FIRST-PLAN MF5: what a successful call changes, so the owner's open screens refresh at once. `projects`: the
 * account's project list; the rest are parts of the project the call worked on (`ProjectPart`). Reads declare none.
 */
export type McpEffect = ProjectPart | 'projects';

/** Where the effects go: the account's own live stream, and a project's (its owner and members, TM1.4). */
export interface McpEventSink {
  publish(userId: string, event: ServerEvent): Promise<void>;
  publishProject(project: { id: string; userId: string }, event: ServerEvent): Promise<void>;
}

/** One MCP tool: its scope, schemas, hints and what it does. Results are structured JSON, never instructions. */
export interface McpToolDef<I extends z.ZodObject = z.ZodObject, O extends z.ZodType = z.ZodType> {
  name: string;
  title: string;
  description: string;
  scope: McpScope;
  /**
   * TEAMS-PLAN TM1.2 (§3): the right it needs on a project someone shared with this account; null for a tool with no
   * project (or one that checks per project itself). The owner holds every right.
   */
  right: ProjectRight | null;
  annotations: McpToolHints;
  /** EB5.2: the card an app with MCP Apps shows with the answer. */
  card?: string;
  /** Listed only for accounts with this feature. */
  feature?: AccountFeature;
  input: I;
  output: O;
  limit?: McpToolLimit;
  /** MF5: what it changes on success; empty for reads. Every write declares at least one (a test checks). */
  effects: readonly McpEffect[];
  /** Set when the service the tool calls already sends these events to the owner (MF5.3), so they aren't sent twice. */
  effectsSentByService?: true;
  run(ctx: McpCallContext, input: z.infer<I>): Promise<z.infer<O> | McpToolContent | McpOpenPage>;
}

/** A result that carries content other than JSON (a screenshot), with its structured part. */
export interface McpToolContent {
  kind: 'content';
  content: ({ type: 'image'; data: string; mimeType: string } | { type: 'text'; text: string })[];
  structured: Record<string, unknown>;
}

/** The app opens this page for the owner, then sends the same call again with what they said. */
export interface McpOpenPage {
  kind: 'open-page';
  url: string;
  message: string;
}

export function defineTool<I extends z.ZodObject, O extends z.ZodType>(
  def: McpToolDef<I, O>,
): McpToolDef<I, O> {
  return def;
}

/** The general limit on every tool call (MCP-SERVER-PLAN 6.2). */
const GENERAL_LIMIT: McpToolLimit = { perGrant: 120, perUser: 300, windowSeconds: 60 };

export interface CallToolResultLike {
  [key: string]: unknown;
  content: McpToolContent['content'];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  /** EB5.3: not an answer yet: the app opens this page first (the server factory asks it to). */
  openPage?: McpOpenPage;
}

function errorResult(error: McpToolError, meta?: Record<string, unknown>): CallToolResultLike {
  const body = {
    error: {
      code: error.code,
      message: error.message,
      ...(error.hint ? { hint: error.hint } : {}),
      ...error.details,
    },
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(body) }],
    ...(meta ? { _meta: meta } : {}),
  };
}

const logger = new Logger('McpTools');

/** MF4 5.4: where the owner's hint sits in a structured result. */
export const OWNER_HINT_KEY = 'ownerHint';

/**
 * Every tool's output schema, with room for the owner's hint. Some hosts (Codex, Claude Code's CLI) give the model only
 * the structured result when there is one, so the hint must be in it too; a host that checks the result against the
 * schema needs the field declared.
 */
export function withOwnerHint(output: z.ZodType): z.ZodType {
  if (!(output instanceof z.ZodObject)) return output;
  // No description per tool: the server's instructions say what it is, and the tool list has a size budget (MF6.8).
  return output.extend({ [OWNER_HINT_KEY]: z.looseObject({}).optional() });
}

/**
 * MF4 5.4: the owner's hint on a result: in the structured result (`ownerHint`), which is all some hosts show the
 * model, and as a text block of its own after the result, for hosts that show the text.
 */
export function addOwnerHint(result: CallToolResultLike, hint: OwnerHint): CallToolResultLike {
  return {
    ...result,
    content: [...result.content, { type: 'text', text: JSON.stringify(hint) }],
    ...(result.structuredContent
      ? { structuredContent: { ...result.structuredContent, [OWNER_HINT_KEY]: hint } }
      : {}),
  };
}

/** MF5: the events a successful call's effects stand for, for the owner's open screens. */
export function effectEvents(
  effects: readonly McpEffect[],
  projectId: string | null,
): ServerEvent[] {
  const events: ServerEvent[] = [];
  if (effects.includes('projects')) events.push({ type: 'projects.changed' });
  const parts = effects.filter((effect): effect is ProjectPart => effect !== 'projects');
  if (parts.length > 0 && projectId) events.push({ type: 'project.changed', projectId, parts });
  return events;
}

/** Sends a call's events; a failure is logged, never the tool's failure (its change is already saved). */
export async function publishEffects(
  sink: McpEventSink | undefined,
  def: Pick<McpToolDef, 'name' | 'effects' | 'effectsSentByService'>,
  ctx: McpCallContext,
): Promise<void> {
  if (!sink || def.effectsSentByService) return;
  for (const event of effectEvents(def.effects, ctx.projectId)) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- at most two events, in order
      await (event.type === 'project.changed' && ctx.ownerId
        ? sink.publishProject({ id: event.projectId, userId: ctx.ownerId }, event)
        : sink.publish(ctx.auth.userId, event));
    } catch (error) {
      logger.warn(
        `mcp.tool.event_failed tool=${def.name} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}

/** The general and the tool's own limits. Our own chat's calls count against the same person's (EB9.1). */
export async function checkLimits(
  def: Pick<McpToolDef, 'name' | 'limit'>,
  auth: Pick<McpAuth, 'grantId' | 'userId'>,
  limiter: McpRateLimiter,
): Promise<void> {
  for (const limit of [GENERAL_LIMIT, ...(def.limit ? [def.limit] : [])]) {
    const scope = limit === GENERAL_LIMIT ? 'all' : def.name;
    // oxlint-disable-next-line no-await-in-loop -- at most two limits, and the second only if the first passed
    const waits = await Promise.all([
      limiter.hit(`tool:${scope}:g:${auth.grantId}`, limit.perGrant, limit.windowSeconds),
      limiter.hit(`tool:${scope}:u:${auth.userId}`, limit.perUser, limit.windowSeconds),
    ]);
    const wait = Math.max(...waits);
    if (wait > 0) {
      throw new McpToolError(
        'RATE_LIMITED',
        `Too many calls. Try again in ${wait} seconds.`,
        undefined,
        { retryAfterSeconds: wait },
      );
    }
  }
}

/** The `projectId` a call sent, before it's checked (the allowance only reads it). */
function sentProjectId(input: unknown): string | null {
  if (!input || typeof input !== 'object') return null;
  const value = (input as { projectId?: unknown }).projectId;
  return typeof value === 'string' ? value : null;
}

/**
 * Runs one tool call: its scope, the general and its own rate limits, the audit row, and errors turned into tool
 * errors (`isError: true`) the outside AI can act on. Unknown failures are logged and answered without details.
 */
export async function runTool(
  def: McpToolDef,
  auth: McpAuth,
  input: unknown,
  deps: {
    limiter: McpRateLimiter;
    audit: McpAuditService;
    /**
     * MC12.5: the `WWW-Authenticate` value asking for a scope again, for hosts that read it from the result. Null when
     * the owner already left that permission off this connection: asking again would only loop.
     */
    challenge?: (scope: McpScope, description: string) => Promise<string | null>;
    /** MF5: the owner's live event stream, for the call's effects. */
    events?: McpEventSink;
    /** MF4: the project's log (activity) and the owner's hint on the result. */
    log?: McpLogHook;
    /**
     * The account's own allowance (Free's calls an hour and a day); throws `McpToolError` once it's used up. Gets the
     * call's `projectId` as sent (unchecked): work on a project shared with the account counts against its owner.
     */
    allowance?: (userId: string, projectId: string | null) => Promise<void>;
    pages?: McpPages;
  },
): Promise<CallToolResultLike> {
  const started = Date.now();
  const ctx: McpCallContext = {
    auth,
    projectId: null,
    ownerId: null,
    rights: null,
    right: def.right,
    pages: deps.pages ?? NO_PAGES,
    chat: null,
  };
  let result: CallToolResultLike;
  let code: string | null = null;
  let output: unknown;
  try {
    if (!auth.scopes.includes(def.scope)) {
      throw new McpScopeError(
        def.scope,
        `This connection isn't allowed to: ${MCP_SCOPES[def.scope].label}.`,
        // EB0 (2026-12-22): the owner grants it on the consent page, by ticking this line; nothing else turns it on.
        `The owner connects this app again from the builder and ticks "${MCP_SCOPES[def.scope].label}".`,
      );
    }
    await checkLimits(def, auth, deps.limiter);
    // Counted only once the per-minute limits let the call through.
    await deps.allowance?.(auth.userId, sentProjectId(input));
    const parsed = def.input.safeParse(input ?? {});
    if (!parsed.success) {
      throw new McpToolError(
        'BAD_INPUT',
        parsed.error.issues
          .slice(0, 5)
          .map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
          .join('; '),
      );
    }
    output = await def.run(ctx, parsed.data);
    if (output && typeof output === 'object' && (output as McpToolContent).kind === 'content') {
      const rich = output as McpToolContent;
      result = { content: rich.content, structuredContent: rich.structured };
    } else if (
      output &&
      typeof output === 'object' &&
      (output as McpOpenPage).kind === 'open-page'
    ) {
      result = { content: [], openPage: output as McpOpenPage };
    } else {
      result = {
        content: [{ type: 'text', text: JSON.stringify(output) }],
        structuredContent: output as Record<string, unknown>,
      };
    }
  } catch (error) {
    if (error instanceof McpToolError) {
      code = error.code;
      // MC12.5: a missing permission carries the challenge ChatGPT reads to ask the owner again, for the scope that's
      // missing (not always the tool's own: 2026-12-15, asking for the tool's own looped through Reconnect forever).
      const challenge =
        error instanceof McpScopeError && deps.challenge
          ? await deps.challenge(error.scope, error.message)
          : null;
      result =
        error instanceof McpScopeError && deps.challenge && !challenge
          ? errorResult(
              new McpToolError(
                error.code,
                error.message,
                `The owner left "${MCP_SCOPES[error.scope].label}" unticked when they connected this app. Say what it's for; they can connect again from the builder and tick it.`,
              ),
            )
          : errorResult(error, challenge ? { 'mcp/www_authenticate': [challenge] } : undefined);
    } else {
      code = 'INTERNAL';
      // MC12.7: what failed, a reference that matches the log line, and whether trying again is safe. Never internals.
      const reference = randomBytes(4).toString('hex');
      logger.error(
        `mcp.tool.failed tool=${def.name} ref=${reference} ${error instanceof Error ? error.message : String(error)}`,
      );
      result = errorResult(
        new McpToolError(
          'NOT_AVAILABLE',
          `${def.title} failed on our side (reference ${reference}).`,
          def.annotations.readOnlyHint
            ? "Nothing was changed; it's safe to try again."
            : def.annotations.openWorldHint
              ? "Check get_project's latest publish before trying again."
              : "Check get_project's recent changes before trying again: a change saves completely or not at all.",
          { reference },
        ),
      );
    }
  }
  if (code === null) await publishEffects(deps.events, def, ctx);
  // The app calls again with the owner's answer: the log hears of that call, not of both.
  if (!result.openPage && deps.log && ctx.projectId && ctx.ownerId) {
    const hint = await deps.log.afterCall(
      def,
      auth,
      { id: ctx.projectId, userId: ctx.ownerId },
      output,
      code === null,
    );
    if (hint) result = addOwnerHint(result, hint);
  }
  await deps.audit.record({
    grantId: auth.grantId,
    userId: auth.userId,
    projectId: ctx.projectId,
    tool: def.name,
    ok: code === null,
    errorCode: code,
    durationMs: Date.now() - started,
  });
  return result;
}
