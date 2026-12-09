import { createXai } from '@ai-sdk/xai';
import { type AiProvider, type CatalogEntry, promptCacheKeyFetch } from './provider';

/** Q1.5: xAI caches prompts per server; this header routes a conversation's calls to one server, and the
 * Responses API (what `@ai-sdk/xai` uses) reads the same id as `prompt_cache_key` in the body. */
const CONVERSATION_HEADER = 'x-grok-conv-id';

/** Grok 4.3 below 200k-token prompts (runs are capped well under that by `AI_MAX_INPUT_TOKENS`)
 * (https://docs.x.ai/docs/models, checked 2026-09-25). */
const GROK_4_3: CatalogEntry = {
  limits: { contextWindow: 1_000_000, maxOutputTokens: 32_768 },
  price: { input: 1.25, output: 2.5, cached: 0.2 },
};
/** https://docs.x.ai/docs/models, checked 2026-09-25. */
const GROK_4_7: CatalogEntry = {
  limits: { contextWindow: 500_000, maxOutputTokens: 65_536 },
  price: { input: 2, output: 6, cached: 0.5 },
};
const GROK_BUILD: CatalogEntry = {
  limits: { contextWindow: 256_000, maxOutputTokens: 32_768 },
  price: { input: 1, output: 2, cached: 0.2 },
};

/** xAI's Grok models (AI-COST-PLAN Q2): grok-4.3 with reasoning off for quick edits, grok-4.7 for design work. */
export const xai: AiProvider = {
  label: 'xAI',
  consoleUrl: 'https://console.x.ai',
  catalog: [
    ['grok-4.7', GROK_4_7],
    ['grok-build', GROK_BUILD],
    ['grok-4.20', GROK_4_3],
    // Grok 4.1 Fast (both `-reasoning` and `-non-reasoning`) launched at $0.20 / $0.50 / $0.05. xAI retired it on
    // 2026-05-15: the ids still work but are served and billed as grok-4.3
    // (https://docs.x.ai/developers/migration/may-15-retirement).
    ['grok-4-1-fast', GROK_4_3],
    ['grok-4.3', GROK_4_3],
  ],
  languageModels: (apiKey) => {
    const provider = createXai({ apiKey, fetch: promptCacheKeyFetch(CONVERSATION_HEADER) });
    return (modelId) => provider(modelId);
  },
  providerOptions: (effort) => ({
    xai: {
      // Q4.1: xAI doesn't keep owners' data server-side. Reasoning still carries across tool rounds: with
      // `store: false` the SDK asks for (and sends back) the encrypted reasoning, which keeps Grok from looping.
      store: false,
      ...(effort ? { reasoningEffort: effort } : {}),
    },
  }),
  conversationHeaders: (conversationId) => ({ [CONVERSATION_HEADER]: conversationId }),
  openAiCompatible: {
    baseURL: 'https://api.x.ai/v1/',
    reasoningParams: (effort) => ({ reasoning_effort: effort }),
  },
};
