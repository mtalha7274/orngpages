import type { LanguageModelV4, SharedV4ProviderOptions as ProviderOptions } from '@ai-sdk/provider';
import type { HostPin } from '../host-pins';

export type ReasoningEffort = 'none' | 'low' | 'medium' | 'high';

export interface ModelLimits {
  contextWindow: number;
  maxOutputTokens: number;
}

/** USD per 1M tokens. `cached` is the price of input served from the provider's prompt cache. */
export interface ModelPrice {
  input: number;
  output: number;
  cached: number;
}

export interface CatalogEntry {
  limits: ModelLimits;
  price: ModelPrice;
  /** Introductory price and the day it ends (exclusive), after which `price` applies. */
  intro?: { price: ModelPrice; until: string };
  /** False for a text-only model: no screenshots or image attachments go to it. Default true. */
  vision?: boolean;
  /** The model always reasons and rejects effort `none` (Z.ai GLM 5.3); it gets `low` instead. */
  reasoningRequired?: boolean;
  /** AGENT-QUALITY-PLAN AQ2.1: the sampling the model maker recommends for agent work, sent with every agent call so
   * every host serves the model the same way (hosts otherwise apply their own defaults). */
  sampling?: { temperature?: number; topP?: number };
}

/**
 * One AI provider (xAI, OpenAI, OpenRouter…) as a plugin: everything provider-specific lives behind this, so
 * switching provider is the one import in `active.ts` (plus the key in `AI_API_KEY`).
 */
export interface AiProvider {
  /** For logs and the admin dashboard. */
  label: string;
  /** Where to get or top up `AI_API_KEY`, for the log line when it's missing or out of credits. */
  consoleUrl: string;
  /** Limits and prices of the provider's models (the `AI_MODEL_*` env values pick which), matched by id prefix so dated ids still resolve. */
  catalog: [prefix: string, entry: CatalogEntry][];
  /** The agent's models, over the AI SDK. `fallbacks`: models the provider may fail over to by itself (on its own
   * errors and rate limits), where it supports that. `routing`: what `routing()` returned for this call's purpose.
   * `hosts`: BUILDER-ENHANCEMENTS EN12, the run's host pins; a provider that routes between hosts keeps the run's calls
   * on the host that served the last one (its prompt cache), others ignore it. */
  languageModels(
    apiKey: string,
  ): (
    modelId: string,
    options?: { fallbacks?: string[]; routing?: Record<string, unknown>; hosts?: HostPin },
  ) => LanguageModelV4;
  /** FOLLOW-THROUGH-PLAN T7.2: how the provider should pick the host that serves a call (only for providers that
   * route between hosts, like OpenRouter), as the request body's routing field. Off with `AI_PROVIDER_ROUTING=false`. */
  routing?(purpose: 'chat' | 'build' | 'utility'): Record<string, unknown>;
  /** Passed with every agent call (reasoning effort, no server-side storage…). */
  providerOptions(effort: ReasoningEffort | undefined): ProviderOptions | undefined;
  /** Sent with every call of one chat, so the provider can reuse its prompt cache. */
  conversationHeaders(conversationId: string): Record<string, string>;
  /** Its OpenAI-compatible chat completions endpoint, for drafts, suggestions and summaries (`LlmProvider`), and
   * the body fields that set the reasoning effort there (none: the parameter isn't sent). */
  openAiCompatible: {
    baseURL: string;
    reasoningParams?: (effort: ReasoningEffort) => Record<string, unknown>;
    /** The body field `routing()` goes in. */
    routingParam?: string;
    /** Z12: body fields that make the provider report what it billed in the usage chunk. */
    usageParams?: Record<string, unknown>;
  };
}

/** A `fetch` that copies a conversation header into the Responses API body as `prompt_cache_key`, the id the
 * provider keys its prompt cache on. */
export function promptCacheKeyFetch(header: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    const conversation = headers.get(header);
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (conversation && typeof init?.body === 'string' && url.endsWith('/responses')) {
      try {
        const body = JSON.parse(init.body) as Record<string, unknown>;
        body.prompt_cache_key ??= conversation;
        return fetch(input, { ...init, body: JSON.stringify(body) });
      } catch {
        // Not JSON: send it as it was.
      }
    }
    return fetch(input, init);
  };
}
