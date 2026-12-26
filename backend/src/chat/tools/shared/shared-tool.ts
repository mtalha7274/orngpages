import { PRODUCT_NAME } from '@repo/shared';
import { MCP_SCOPE_IDS } from '@repo/shared/mcp';
import { Logger } from '@nestjs/common';
import type { z } from 'zod';
import { CHAT_SIGNER_NAME } from '../../../mcp/server/log-bridge';
import { type McpErrorCode, McpToolError } from '../../../mcp/server/mcp-error';
import {
  type McpCallContext,
  type McpToolContent,
  type McpToolDef,
  NO_PAGES,
} from '../../../mcp/server/tool-kit';
import type {
  AgentTool,
  OwnerAsk,
  ToolContext,
  ToolFailure,
  ToolKind,
  ToolResult,
} from '../agent-tool.interface';
import type { SharedToolRunner } from './shared-tool-runner';

const logger = new Logger('SharedTools');

/** What our own chat adds to a tool it shares with the MCP server: how it shows, and what of it the model sees. */
export interface SharedToolSpec {
  name: string;
  kind: ToolKind;
  label(input: Record<string, unknown>): string;
  /** The owner's line once it's done. */
  summary?(output: Record<string, unknown>, input: Record<string, unknown>): string | null;
  /** The card in the chat for what only the owner decides (EB9.3). */
  ask?: (result: ToolResult, input: Record<string, unknown>) => OwnerAsk | null;
  /** Fields that only make sense for an outside app; they keep their default. The project's id is always left out. */
  leaveOut?: readonly string[];
  untrustedFields?: readonly string[];
  maxCalls?: number;
  maxResultChars?: number;
  waitsOutside?: true;
}

/** Nothing the model could do better: it isn't sent back to try again. */
const NOT_ITS_FAULT: ReadonlySet<McpErrorCode> = new Set([
  'NOT_AVAILABLE',
  'RATE_LIMITED',
  'FORBIDDEN_RIGHT',
  'FORBIDDEN_SCOPE',
  'PLAN_REQUIRED',
  'NOT_FOUND',
]);

function refusal(code: string, message: string, hint?: string): ToolFailure {
  return { ok: false, error: { code, message, ...(hint ? { hint } : {}), final: true } };
}

/**
 * EXTERNAL-BACKEND-PLAN EB9.1: who calls, for a tool the MCP server also has. The project is the run's own and nothing
 * else can be reached; the person is the one who sent the message, with the rights they have right now (`resolve` reads
 * them again on every call). Scopes are what an owner allows an outside app, so our own chat has them all.
 */
export function chatCallContext(ctx: ToolContext, right: McpToolDef['right']): McpCallContext {
  return {
    auth: {
      userId: ctx.actorUserId ?? ctx.user.id,
      grantId: ctx.runId,
      clientName: CHAT_SIGNER_NAME,
      scopes: [...MCP_SCOPE_IDS],
      projectIds: [ctx.project.id],
      stepUp: 'tool',
    },
    projectId: null,
    ownerId: null,
    rights: null,
    right,
    pages: NO_PAGES,
    chat: {
      runId: ctx.runId,
      agreedToCost: ctx.agreedToCost ?? false,
      ...(ctx.signal ? { signal: ctx.signal } : {}),
    },
  };
}

/** The tool as the chat offers it: no project id to send, and none of the fields that are for outside apps. */
function chatInput(def: McpToolDef, leaveOut: readonly string[]): z.ZodObject {
  const names = ['projectId', ...leaveOut].filter((name) => name in def.input.shape);
  return def.input.omit(Object.fromEntries(names.map((name) => [name, true])) as never);
}

/**
 * EB9.1: one of the MCP server's tools, for our own chat. The same definition runs both ways, checks and all, so what a
 * connected AI can do and what our chat can do never drift (`mcp/server/agent-bridge.ts` is the other direction).
 */
export function sharedTool(
  def: McpToolDef,
  spec: SharedToolSpec,
  runner: SharedToolRunner,
): AgentTool<Record<string, unknown>> {
  const writes = def.effects.length > 0;
  return {
    name: def.name,
    description: def.description,
    input: chatInput(def, spec.leaveOut ?? []),
    kind: spec.kind,
    label: (input) => spec.label(input),
    ...(spec.ask ? { ask: spec.ask } : {}),
    ...(spec.untrustedFields ? { untrustedFields: spec.untrustedFields } : {}),
    ...(spec.maxCalls ? { maxCalls: spec.maxCalls } : {}),
    ...(spec.maxResultChars ? { maxResultChars: spec.maxResultChars } : {}),
    ...(spec.waitsOutside ? { waitsOutside: true as const } : {}),
    async execute(ctx, input) {
      // "Open as user" never reaches an owner's Supabase or its people's data, as on their Supabase page.
      if (ctx.impersonated && def.feature === 'supabase' && (writes || def.right === 'customers')) {
        return refusal(
          'NOT_ALLOWED',
          `Someone from the ${PRODUCT_NAME} team has this account open, and only its owner changes their Supabase or reads its rows.`,
        );
      }
      // The owner pressed Stop while this call waited its turn.
      if (writes && ctx.signal?.aborted) {
        return refusal('STOPPED', 'The owner stopped this. Nothing was changed.');
      }
      const call = chatCallContext(ctx, def.right);
      try {
        const output = await runner.run(def, call, {
          ...def.input.parse({ ...input, projectId: ctx.project.id }),
        });
        if (writes) await runner.refresh(ctx.project);
        const facts = plain(output);
        const summary = spec.summary?.(facts, input);
        return { ...facts, ...(summary ? { summary } : {}), ok: true };
      } catch (error) {
        if (error instanceof McpToolError) {
          const { code, message, hint } = error;
          return NOT_ITS_FAULT.has(code)
            ? refusal(code, message, hint)
            : { ok: false, error: { code, message, ...(hint ? { hint } : {}) } };
        }
        logger.error(
          `shared_tool.failed tool=${def.name} runId=${ctx.runId} ${error instanceof Error ? error.message : String(error)}`,
        );
        return refusal('NOT_AVAILABLE', `${def.title} failed on our side. Say so, and carry on.`);
      }
    },
  };
}

function plain(output: unknown): Record<string, unknown> {
  const rich = output as Partial<McpToolContent>;
  return rich.kind === 'content' ? rich.structured! : (output as Record<string, unknown>);
}
