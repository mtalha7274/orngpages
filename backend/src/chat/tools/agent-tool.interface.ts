import type { ProjectRight } from '@repo/shared';
import type { BackendAskData, ChatCard, OptionsPromptData, SectionRef } from '@repo/shared/agent';
import type { z } from 'zod';
import type { CurrentUserPayload } from '../../auth/current-user.decorator';
import type { ProjectEntity } from '../../database/entities';

export type ToolKind = 'read' | 'mutate' | 'memory' | 'ui' | 'action';

/**
 * Per-call context every tool's `execute` receives (B9.2.2). The plan describes a `services` grab-bag
 * alongside these fields; we inject the services a tool needs straight into its constructor instead (Nest's
 * own idiom, and what every other service in this codebase already does) — this context only carries what's
 * genuinely per-call and can't come from DI.
 */
export interface ToolContext {
  user: CurrentUserPayload;
  project: ProjectEntity;
  runId: string;
  /** The run's chat. CHAT-ATTACHMENTS-PLAN FA6.3: `read_attachment` reads only this chat's files. */
  sessionId?: string;
  toolCallId: string;
  clientTimezone: string;
  sectionRefs: SectionRef[];
  explicitPublishIntent: boolean;
  /** CLEAN-APPS-PLAN CL4.1: requirements asked before this turn, which its checks leave out. Unset in a first build. */
  earlierRequirements?: ReadonlySet<string>;
  /** TEAMS-PLAN TM1.3: the rights of the person who started the run, when that isn't the owner; unset means the
   * owner's (every right). The agent can't do for someone what they couldn't do themselves. */
  rights?: ReadonlySet<ProjectRight>;
  /** EXTERNAL-BACKEND-PLAN EB9.1: who sent the message (`user` is always the project's owner, who pays). Unset: the
   * owner. The tools shared with the MCP server look up this person's rights again on every call. */
  actorUserId?: string;
  /** "Open as user" by our team: never the owner's Supabase. */
  impersonated?: boolean;
  /** The message is the owner's tap on yes, to what Supabase bills for a new project (EB9.3). */
  agreedToCost?: boolean;
  /** The run was stopped: a change that still waits its turn doesn't start. */
  signal?: AbortSignal;
}

export type ToolSuccess = Record<string, unknown> & { ok: true };
export interface ToolFailure {
  ok: false;
  /** `problems`: how many problems the build check found in a refused write (BUILDER-ENHANCEMENTS J9: "The first
   * draft had 3 problems"). */
  /** `final`: sending it again differently doesn't help (a right, a limit, a service that's down), so it isn't an edit
   * that failed. */
  error: { code: string; message: string; hint?: string; problems?: number; final?: true };
}
export type ToolResult = ToolSuccess | ToolFailure;

/** EB9.3: something the owner decides, shown as a card in the chat. */
export interface OwnerAsk {
  /** The turn ends here; the owner's answer starts the work again. Otherwise it carries on with the rest. */
  stops: boolean;
  part: { type: 'backend'; data: BackendAskData } | { type: 'options'; data: OptionsPromptData };
}

/** `AgentTool<I, O>` (B9.2.1). Every tool is a `@AgentTool()`-decorated Nest provider discovered by
 * `ToolRegistry` — never called directly, only ever through the registry + execution wrapper. */
export interface AgentTool<I = unknown, O extends ToolResult = ToolResult> {
  name: string;
  description: string;
  input: z.ZodType<I>;
  kind: ToolKind;
  /** How much of the result the model sees (default 12,000 characters); for tools whose result *is* the content,
   * like `read_file`, `layout_examples` or `import_site`. */
  maxResultChars?: number;
  /** The same call may run this often in a turn (default once): it answers differently later, or is safe to repeat. */
  maxCalls?: number;
  /** EB9.1: it waits for the owner's Supabase, minutes at times. That time isn't the turn's, and not a silent model. */
  waitsOutside?: true;
  /** When true, the orchestrator stops the turn immediately after this tool runs rather than calling the
   * model again (`present_options`). */
  endsTurn?: boolean;
  /** Short present-progressive label for the UI chip while the tool runs ("Updating your headline…"). */
  label(input: I): string;
  execute(ctx: ToolContext, input: I): Promise<O>;
  /** Rich inline card to render for a successful result (`search_stock_photos`'s `stock_photos` card, CRM
   * lookups' `domain` cards, …). Most tools have none. */
  toCard?(result: O): ChatCard | null;
  /** EB9.3: what the result asks the owner. */
  ask?(result: ToolResult, input: I): OwnerAsk | null;
  /** B9.4.7: result fields holding text from outside (a lead's message, a fetched page, stock photo alt text),
   * as dotted paths with `*` for array items (`records.*.message`). The model sees them wrapped in
   * `<untrusted_data>`; cards and stored results keep the plain text. */
  untrustedFields?: readonly string[];
}
