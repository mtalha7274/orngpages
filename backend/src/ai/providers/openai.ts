import { createOpenAI } from '@ai-sdk/openai';
import { type AiProvider, type CatalogEntry, promptCacheKeyFetch } from './provider';

const CONVERSATION_HEADER = 'x-conversation-id';

/** Launch prices (https://openai.com/api/pricing). Check them, and the model ids below, before switching. */
const GPT_5: CatalogEntry = {
  limits: { contextWindow: 400_000, maxOutputTokens: 128_000 },
  price: { input: 1.25, output: 10, cached: 0.125 },
};
const GPT_5_MINI: CatalogEntry = {
  limits: { contextWindow: 400_000, maxOutputTokens: 128_000 },
  price: { input: 0.25, output: 2, cached: 0.025 },
};

/** OpenAI over the Responses API. */
export const openai: AiProvider = {
  label: 'OpenAI',
  consoleUrl: 'https://platform.openai.com',
  // Longest prefix first: `gpt-5-mini` must not match `gpt-5`.
  catalog: [
    ['gpt-5-mini', GPT_5_MINI],
    ['gpt-5', GPT_5],
  ],
  languageModels: (apiKey) => {
    const provider = createOpenAI({ apiKey, fetch: promptCacheKeyFetch(CONVERSATION_HEADER) });
    return (modelId) => provider(modelId);
  },
  providerOptions: (effort) => ({
    openai: {
      // Q4.1: no owner data kept server-side; the encrypted reasoning is sent back between tool rounds instead.
      store: false,
      include: ['reasoning.encrypted_content'],
      ...(effort ? { reasoningEffort: effort } : {}),
    },
  }),
  conversationHeaders: (conversationId) => ({ [CONVERSATION_HEADER]: conversationId }),
  openAiCompatible: {
    baseURL: 'https://api.openai.com/v1/',
    reasoningParams: (effort) => ({ reasoning_effort: effort }),
  },
};
