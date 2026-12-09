import type { z } from 'zod';

/** `assistant`: a chat assistant's answer to a site visitor (ORNGBOT-PLAN). `app`: AI inside an owner's app or an AI
 * key's call (AI-KEYS-PLAN AK5.1). */
export type LlmPurpose = 'chat' | 'build' | 'draft' | 'utility' | 'assistant' | 'app';
export type LlmRole = 'system' | 'user' | 'assistant' | 'tool';

export interface LlmTextPart {
  type: 'text';
  text: string;
}

/** `url` is a direct https URL — an asset's variant URL or a `data:` URI (B6.6.2's 960px attachment). */
export interface LlmImagePart {
  type: 'image';
  url: string;
}

export type LlmContentPart = LlmTextPart | LlmImagePart;

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface LlmMessage {
  role: LlmRole;
  /** A plain string for the common case; parts for multimodal (image) content. */
  content: string | LlmContentPart[];
  /** Set on an `assistant` message that issued tool calls (no `content` alongside, per OpenAI's shape). */
  toolCalls?: LlmToolCall[];
  /** Set on a `tool` message: which call this responds to. */
  toolCallId?: string;
}

export interface LlmToolDef {
  name: string;
  description: string;
  /** JSON Schema (from `z.toJSONSchema()`), not a zod schema — kept provider-agnostic. */
  parameters: Record<string, unknown>;
}

export type LlmFinishReason = 'stop' | 'tool_calls' | 'length' | 'content_filter' | 'error';

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  /** PRICING-UPDATED-PLAN Z12: what the call cost. The provider's billed cost when it reported one, our catalog
   * estimate otherwise. Credits, the runner's caps, the daily limit and the admin all use this. */
  costUsd: number;
  /** Our catalog estimate (tokens × catalog price), kept to spot stale prices. */
  estimatedUsd?: number;
  /** What the provider billed (OpenRouter's usage accounting); null when it didn't say. */
  billedUsd?: number | null;
  /** The provider's id for the call (OpenRouter's generation id), to look it up later. */
  generationId?: string | null;
}

export type LlmStreamChunk =
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call-delta'; index: number; id?: string; name?: string; argumentsDelta?: string }
  | { type: 'tool-call-complete'; toolCall: LlmToolCall }
  | { type: 'usage'; usage: LlmUsage }
  | { type: 'finish'; reason: LlmFinishReason };

export interface LlmRequest {
  purpose: LlmPurpose;
  /** A model id to call instead of the purpose's (`ModelRouter.route`): an OrngBot's chosen model (ORNGBOT-APP-PLAN
   * BA22). Everything else (reasoning, routing, the price) follows this model. */
  model?: string;
  messages: LlmMessage[];
  tools?: LlmToolDef[];
  toolChoice?: 'auto' | 'none' | 'required';
  maxTokens?: number;
  /** Lets a caller cancel an in-flight call (B9.5.6's turn abort) in addition to the provider's own internal
   * timeouts — the provider combines both rather than replacing its own cancellation. */
  signal?: AbortSignal;
}

export interface LlmCompleteResult {
  text: string;
  toolCalls: LlmToolCall[];
  finishReason: LlmFinishReason;
  usage: LlmUsage;
}

export interface StructuredRequest<T> extends LlmRequest {
  schemaName: string;
  schema: z.ZodType<T>;
  /** Called with each call's usage (a repair retry is a second call), for the caller's usage rows. */
  onUsage?: (usage: LlmUsage) => void;
}

/** B7.2.5: every provider failure surfaces as one of these, never a raw SDK/HTTP error. */
export type LlmErrorCode =
  | 'RATE_LIMITED'
  | 'CONTEXT_TOO_LONG'
  | 'PROVIDER_UNAVAILABLE'
  | 'CONTENT_FILTERED'
  | 'INVALID_TOOL_ARGS'
  | 'TIMEOUT'
  | 'UNKNOWN';

export class LlmError extends Error {
  constructor(
    readonly code: LlmErrorCode,
    message: string,
    override readonly cause?: unknown,
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

export const LLM_PROVIDER = Symbol('LLM_PROVIDER');

/** Provider-neutral LLM access (B7.1.2), implemented by `OpenAiCompatibleLlmProvider` over the active provider
 * plugin (`providers/active.ts`). */
export interface LlmProvider {
  stream(req: LlmRequest): AsyncIterable<LlmStreamChunk>;
  complete(req: LlmRequest): Promise<LlmCompleteResult>;
  structured<T>(req: StructuredRequest<T>): Promise<T>;
}
