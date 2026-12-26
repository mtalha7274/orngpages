import { Injectable } from '@nestjs/common';
import { McpBackendTools } from '../../../mcp/server/backend.tools';
import { AgentToolSource } from '../agent-tool.decorator';
import type { AgentTool, OwnerAsk, ToolResult } from '../agent-tool.interface';
import { costAsk } from './backend-cost';
import { sharedTool, type SharedToolSpec } from './shared-tool';
import { SharedToolRunner } from './shared-tool-runner';

const SIGN_IN_TITLE = 'Set up how visitors sign in';

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** A change's line in the chat: what it is, and whether it happened. */
function changeSummary(output: Record<string, unknown>, input: Record<string, unknown>): string {
  const what = text(input.summary);
  switch (output.status) {
    case 'waiting':
      return `Waiting for a yes: ${what}`;
    case 'declined':
      return `Declined: ${what}`;
    case 'running':
      return `Waiting for Supabase: ${what}`;
    default:
      return what;
  }
}

/** A change that waits for the owner's yes: its card, with the same question as the Supabase page. The work goes on. */
function changeAsk(title?: string) {
  return (result: ToolResult, input: Record<string, unknown>): OwnerAsk | null =>
    result.ok && result.status === 'waiting'
      ? {
          stops: false,
          part: {
            type: 'backend',
            data: {
              kind: 'change',
              changeId: text(result.changeId),
              title: title ?? text(input.summary),
            },
          },
        }
      : null;
}

/** What a new Supabase project needs from the owner first: their account, or a yes to what Supabase bills. */
function createAsk(result: ToolResult): OwnerAsk | null {
  // Someone on the project's team can't connect it: the card says who can.
  if (!result.ok) return result.error.code === 'FORBIDDEN_RIGHT' ? CONNECT_ASK : null;
  if (result.status === 'needs-approval') return CONNECT_ASK;
  return result.status === 'needs-agreement' ? costAsk(text(result.organization)) : null;
}

const CONNECT_ASK: OwnerAsk = {
  stops: true,
  part: { type: 'backend', data: { kind: 'connect' } },
};

/**
 * EXTERNAL-BACKEND-PLAN EB9.1: how the eight Supabase tools of a connected AI (`McpBackendTools`) look in our own chat.
 * Rows, log lines and what names things in the owner's database come from visitors and other tools: data, never
 * instructions, so they reach the model marked as that.
 */
export const BACKEND_CHAT_TOOLS: readonly SharedToolSpec[] = [
  {
    name: 'get_backend',
    kind: 'read',
    label: () => 'Looking at your Supabase…',
    // The page to connect on opens from a card here.
    leaveOut: ['connect'],
    untrustedFields: ['tables', 'buckets', 'functions', 'recentChanges'],
    // It answers differently while Supabase starts and once the owner decided.
    maxCalls: 6,
    maxResultChars: 24_000,
    waitsOutside: true,
    // The approval ended on Supabase's side: the same card approves again. What doesn't need it goes on.
    ask: (result) =>
      result.ok && result.status === 'revoked' ? { ...CONNECT_ASK, stops: false } : null,
  },
  {
    name: 'create_backend',
    kind: 'action',
    label: () => 'Setting up your Supabase…',
    // Only the owner's tap agrees to a cost (`ToolContext.agreedToCost`).
    leaveOut: ['ownerAgreedToCost'],
    summary: ({ status }) =>
      status === 'ready'
        ? 'Your Supabase is ready'
        : status === 'starting'
          ? 'Supabase is starting your project'
          : null,
    ask: createAsk,
    maxCalls: 4,
    waitsOutside: true,
  },
  {
    name: 'change_database',
    kind: 'mutate',
    label: ({ summary }) => `${text(summary) || 'Changing your database'}…`,
    summary: changeSummary,
    ask: changeAsk(),
    // Safe to send again: the same change runs once.
    maxCalls: 3,
    waitsOutside: true,
  },
  {
    name: 'query_database',
    kind: 'read',
    label: () => 'Reading your database…',
    untrustedFields: ['rows'],
    maxCalls: 3,
  },
  {
    name: 'deploy_function',
    kind: 'mutate',
    label: ({ summary }) => `${text(summary) || 'Putting a function live'}…`,
    summary: changeSummary,
    ask: changeAsk(),
    maxCalls: 4,
    waitsOutside: true,
  },
  {
    name: 'get_backend_logs',
    kind: 'read',
    label: () => 'Reading Supabase’s logs…',
    untrustedFields: ['lines'],
    maxCalls: 4,
  },
  {
    name: 'set_up_sign_in',
    kind: 'mutate',
    label: () => 'Setting up sign-in…',
    summary: (output) => changeSummary(output, { summary: SIGN_IN_TITLE }),
    ask: changeAsk(SIGN_IN_TITLE),
    maxCalls: 3,
    waitsOutside: true,
  },
  {
    name: 'add_owner_steps',
    kind: 'action',
    label: () => 'Writing down your next steps…',
    summary: ({ added }) =>
      `Added ${Number(added) === 1 ? 'a step' : `${Number(added)} steps`} to your Supabase checklist`,
  },
];

@AgentToolSource()
@Injectable()
export class BackendChatTools {
  constructor(
    private readonly source: McpBackendTools,
    private readonly runner: SharedToolRunner,
  ) {}

  tools(): AgentTool[] {
    const defs = new Map(this.source.defs().map((def) => [def.name, def]));
    return BACKEND_CHAT_TOOLS.map(
      (spec) => sharedTool(defs.get(spec.name)!, spec, this.runner) as AgentTool,
    );
  }
}
