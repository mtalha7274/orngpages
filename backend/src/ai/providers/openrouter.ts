import { createOpenRouter } from '@openrouter/ai-sdk-provider';
import type { AiProvider, CatalogEntry } from './provider';
import { pinnedToHost } from './openrouter-hosts';

/** OpenRouter bills the upstream provider's price (https://openrouter.ai/api/v1/models, checked 2026-10-01). */
const QWEN_3_7_PLUS: CatalogEntry = {
  limits: { contextWindow: 1_000_000, maxOutputTokens: 32_768 },
  price: { input: 0.32, output: 1.28, cached: 0.064 },
};
const QWEN_3_8_FLASH: CatalogEntry = {
  limits: { contextWindow: 500_000, maxOutputTokens: 65_536 },
  price: { input: 0.15, output: 0.47, cached: 0.016 },
};
/** Z.ai GLM 5.3 Flash: tools and images, 1M context. Only for turns that carry images (owner screenshots, the visual
 * check): GLM 5.3 can't see them. It used to serve the chat lanes too, where it skipped edits and sent malformed
 * tool input too often (2026-10-10). */
const GLM_5_3_FLASH: CatalogEntry = {
  limits: { contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  price: { input: 0.15, output: 0.5, cached: 0.03 },
  // "Reasoning is mandatory for this endpoint and cannot be disabled" (OpenRouter, 2026-10-01).
  reasoningRequired: true,
  sampling: { temperature: 1, topP: 0.95 },
};
/** Z.ai GLM 5.3: every text lane (build, quick, ask, intake) and the utility calls. Text only, so turns with images
 * run on the vision model instead. Z12.3: Z.ai's own
 * price, which most full-precision hosts match (checked 2026-10-07); the catalog was $0.30/M input, about a fifth. */
const GLM_5_3: CatalogEntry = {
  limits: { contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  price: { input: 1.4, output: 4.4, cached: 0.26 },
  vision: false,
  reasoningRequired: true,
  // AGENT-QUALITY-PLAN AQ2.1: Z.ai's documented defaults for GLM 5.3 (docs.z.ai "Migrate to GLM-5.3", checked
  // 2026-10-15); the hosts behind OpenRouter otherwise use their own.
  sampling: { temperature: 1, topP: 0.95 },
};
/** Z.ai GLM 5.3 FlashX (https://openrouter.ai/api/v1/models, checked 2026-10-29): the cheaper model the OrngBot eval
 * (ORNGBOT-PLAN OB11, ORNGBOT-APP-PLAN BA11.9) compares with GLM 5.3 for answers. */
const GLM_5_3_FLASHX: CatalogEntry = {
  limits: { contextWindow: 1_048_576, maxOutputTokens: 131_072 },
  price: { input: 0.37, output: 1.25, cached: 0.09 },
  sampling: { temperature: 1, topP: 0.95 },
};
/** xAI's Grok through OpenRouter (same prices as xAI direct, https://docs.x.ai/docs/models): listed so a lane set to
 * one with `AI_MODEL_*` gets its real window, output limit and price instead of the unknown-model defaults. Both are
 * also OrngBot choices (BA22). Checked 2026-11-01 on https://openrouter.ai/api/v1/models and each model's
 * `/endpoints`: xAI is the only host (Grok 4.7's US endpoint charges 10% more; the `priority` tier, double, is opt-in
 * and never used), and both double every price above 200k input tokens, which an answer never reaches. Grok 4.3
 * reasons only when asked; Grok 4.7 always reasons. */
const GROK_4_3: CatalogEntry = {
  limits: { contextWindow: 1_000_000, maxOutputTokens: 900_000 },
  price: { input: 1.25, output: 2.5, cached: 0.2 },
};
const GROK_4_7: CatalogEntry = {
  limits: { contextWindow: 500_000, maxOutputTokens: 450_000 },
  price: { input: 2, output: 6, cached: 0.5 },
  reasoningRequired: true,
};
/** Tools and images, 1M context: the chat lanes' fallback. Z12.3: DeepSeek's own price, which most hosts match
 * (checked 2026-10-07); the catalog was below every host's. */
const DEEPSEEK_V4_1_FLASH: CatalogEntry = {
  limits: { contextWindow: 1_048_576, maxOutputTokens: 32_768 },
  price: { input: 0.3, output: 1.2, cached: 0.006 },
};
/**
 * AI-SETTINGS-PLAN AM0.2: Capable's fallback. Text only (https://openrouter.ai/api/v1/models, checked 2026-12-08:
 * 1M context, 393k output, $0.89 in, $1.51 out, $0.20 cached per million tokens). There is no V4.1 Pro.
 */
const DEEPSEEK_V4_PRO: CatalogEntry = {
  limits: { contextWindow: 1_048_576, maxOutputTokens: 393_216 },
  price: { input: 0.89, output: 1.51, cached: 0.2 },
  vision: false,
};
/** Text only (no images), so a fallback call that carries screenshots must drop them. */
const DEEPSEEK_V3_2: CatalogEntry = {
  limits: { contextWindow: 163_840, maxOutputTokens: 32_768 },
  price: { input: 0.28, output: 0.42, cached: 0.028 },
  vision: false,
};
/**
 * Anthropic's Claude, also OrngBot choices (BA22). Checked 2026-11-01 on https://openrouter.ai/api/v1/models and each
 * model's `/endpoints`: Anthropic, Bedrock, Vertex and Azure all charge the listed price at their global endpoints;
 * their regional ones charge 10% more and price-weighted routing sends few calls there (the billed cost is what
 * credits use anyway). Anthropic caches only marked prompts (`prompt-cache.ts`), and a cache write costs 1.25 times
 * the input price; answers aren't marked. No sampling: no host takes `temperature` or `top_p` for them. Opus and
 * Sonnet always reason (OpenRouter's `reasoning.mandatory`); Haiku reasons only when asked. Sonnet was T6.5a's planner
 * pick (2026-10-04): the most disciplined briefs (no invented facts, only what the kit builds).
 */
const CLAUDE_SONNET_5_5: CatalogEntry = {
  limits: { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  price: { input: 2, output: 10, cached: 0.1 },
  reasoningRequired: true,
};
const CLAUDE_OPUS_5_5: CatalogEntry = {
  limits: { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  price: { input: 4, output: 20, cached: 0.2 },
  reasoningRequired: true,
};
/** Five times every price above 100k input tokens ($0.50 / $2.50 / $0.05), which an answer never reaches. */
const CLAUDE_HAIKU_5_5: CatalogEntry = {
  limits: { contextWindow: 1_000_000, maxOutputTokens: 128_000 },
  price: { input: 0.1, output: 0.5, cached: 0.01 },
};
/**
 * OpenAI's GPT-6, OrngBot choices (BA22). Checked 2026-11-01 on https://openrouter.ai/api/v1/models and each model's
 * `/endpoints`: OpenAI, Azure and Bedrock charge the listed price (regional endpoints 10% more). The `flex` (half
 * price) and `fast`/`ultrafast` (two to six times) endpoints are service tiers a request must opt into, which ours
 * never do. Above 272k input tokens input and cache reads cost double and output 1.5 times, which an answer never
 * reaches. No sampling: the hosts take no `temperature` or `top_p`. Astra and Sol always reason; Luna only when asked.
 */
const GPT_6_ASTRA: CatalogEntry = {
  limits: { contextWindow: 1_050_000, maxOutputTokens: 128_000 },
  price: { input: 10, output: 50, cached: 1 },
  reasoningRequired: true,
};
const GPT_6_1_SOL: CatalogEntry = {
  limits: { contextWindow: 1_050_000, maxOutputTokens: 128_000 },
  price: { input: 2, output: 10, cached: 0.1 },
  reasoningRequired: true,
};
const GPT_6_LUNA: CatalogEntry = {
  limits: { contextWindow: 1_050_000, maxOutputTokens: 128_000 },
  price: { input: 0.1, output: 0.5, cached: 0.01 },
};
/** Re-checked 2026-11-01 (https://openrouter.ai/api/v1/models): both always reason (`reasoning.mandatory`). */
const GPT_5: CatalogEntry = {
  limits: { contextWindow: 400_000, maxOutputTokens: 128_000 },
  price: { input: 1.25, output: 10, cached: 0.125 },
  reasoningRequired: true,
};
const GPT_5_MINI: CatalogEntry = {
  limits: { contextWindow: 400_000, maxOutputTokens: 128_000 },
  price: { input: 0.25, output: 2, cached: 0.025 },
  reasoningRequired: true,
};
/**
 * Google's Gemini, OrngBot choices (BA22). Checked 2026-11-01 on https://openrouter.ai/api/v1/models and each model's
 * `/endpoints`: Google AI Studio and Vertex (global) charge the price below, Vertex's US and EU endpoints 10% more;
 * `flex` and `priority` endpoints are service tiers a request must opt into, which ours never do. No long-context
 * tier. All three always reason (`reasoning.mandatory`) and take `low`, `medium` or `high` (OpenRouter maps the
 * effort to Google's `thinkingLevel`), so `none` is sent as `low`. No sampling: Google recommends its defaults for
 * Gemini, and Vertex takes no `temperature` for the Flash models.
 */
const GEMINI_4_ARGON: CatalogEntry = {
  // Vertex US caps output at 65,536, the others at 943,718.
  limits: { contextWindow: 1_048_576, maxOutputTokens: 943_718 },
  // Full price. OpenRouter showed $2 / $10 / $0.10 on 2026-11-01, a 50% promotion; answers are charged the billed cost.
  price: { input: 4, output: 20, cached: 0.2 },
  reasoningRequired: true,
};
/** Full price (AI Studio and Vertex global; Vertex US charges 10% more). Google's introductory $0.75 / $3.75 / $0.075, 50%
 * off, runs until 2026-12-31; answers are charged OpenRouter's billed cost, so this is only the fallback. */
const GEMINI_3_8_FLASH: CatalogEntry = {
  limits: { contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  price: { input: 1.5, output: 7.5, cached: 0.15 },
  reasoningRequired: true,
};
const GEMINI_3_5_FLASH_LITE: CatalogEntry = {
  limits: { contextWindow: 1_048_576, maxOutputTokens: 65_536 },
  price: { input: 0.3, output: 2.5, cached: 0.03 },
  reasoningRequired: true,
};

/**
 * FOLLOW-THROUGH-PLAN T7.2: which of a model's many hosts serves a call. OpenRouter's default picks mostly by price,
 * which once left a step waiting 50 s for its first token. Measured 2026-10-04 (12 calls per setting): the default
 * picked a 4-bit host that took 5.8 s to start; preferring fast hosts kept the cheap ones and never did. Sorting by
 * speed alone moved GLM 5.3 calls to a host charging over four times the input price, so price still breaks ties:
 * - full or 8-bit precision only: 4-bit copies are faster and worse (`unknown` stays in, since that's how the
 *   model makers' own endpoints report themselves)
 * - no hosts that keep or train on prompts: chats carry owners' business details
 * - slow hosts are tried last (`preferred_*` deprioritizes, never excludes, so a call still finds a host)
 * - hosts known to serve a broken copy are never used (`ignore`)
 * - BUILDER-ENHANCEMENTS EN12: no first-call preference for hosts that cache prompts, since every GLM 5.3 host lists a
 *   cache price (45 endpoints, https://openrouter.ai/api/v1/models/z-ai/glm-5.3/endpoints, checked 2026-11-09); what
 *   loses the cache is hopping between hosts, so a run's later calls are pinned to one (`openrouter-hosts.ts`)
 */
const HOST_RULES = {
  quantizations: ['int8', 'fp8', 'fp16', 'bf16', 'fp32', 'unknown'],
  data_collection: 'deny',
  // 2026-10-10: PrimeIntellect's GLM 5.3 garbles code it copies into tool calls (`submitLabel="Get my quote"` came
  // back as `submitLabel={text}`, 0 of 3 replays of a real quick-edit request; Fireworks, Together and Wafer 3 of 3),
  // so edits never matched the file. Its low latency made it the usual pick for chat calls.
  // 2026-10-17 (CB21): Morph's GLM 5.3 took over a first build mid-run and from its first call wrote only no-op edits
  // and placeholder files (`{version_placeholder}`) until the repeat guard stopped the run; Reka, before it, was fine.
  ignore: ['primeintellect', 'morph'],
};

/**
 * OpenRouter: many providers' models behind one API. The lanes run Z.ai GLM, with DeepSeek as each lane's fallback
 * (CHAT-RELIABILITY-PLAN R3.3); any other OpenRouter id can be set in `AI_MODEL_*`. The prompt cache needs no header:
 * a run's calls are pinned to one host instead (EN12).
 */
export const openrouter: AiProvider = {
  label: 'OpenRouter',
  consoleUrl: 'https://openrouter.ai/settings/keys',
  // Longest prefix first: `openai/gpt-5-mini` must not match `openai/gpt-5`.
  catalog: [
    ['z-ai/glm-5.3-flashx', GLM_5_3_FLASHX],
    ['z-ai/glm-5.3-flash', GLM_5_3_FLASH],
    ['z-ai/glm-5.3', GLM_5_3],
    ['x-ai/grok-4.3', GROK_4_3],
    ['x-ai/grok-4.7', GROK_4_7],
    ['qwen/qwen3.7-plus', QWEN_3_7_PLUS],
    ['qwen/qwen3.8-flash', QWEN_3_8_FLASH],
    ['deepseek/deepseek-v4.1-flash', DEEPSEEK_V4_1_FLASH],
    ['deepseek/deepseek-v4-pro', DEEPSEEK_V4_PRO],
    ['deepseek/deepseek-v3.2', DEEPSEEK_V3_2],
    ['anthropic/claude-opus-5.5', CLAUDE_OPUS_5_5],
    ['anthropic/claude-sonnet-5.5', CLAUDE_SONNET_5_5],
    ['anthropic/claude-haiku-5.5', CLAUDE_HAIKU_5_5],
    ['openai/gpt-6-astra', GPT_6_ASTRA],
    ['openai/gpt-6.1-sol', GPT_6_1_SOL],
    ['openai/gpt-6-luna', GPT_6_LUNA],
    ['openai/gpt-5-mini', GPT_5_MINI],
    ['openai/gpt-5', GPT_5],
    ['google/gemini-4-argon', GEMINI_4_ARGON],
    ['google/gemini-3.8-flash', GEMINI_3_8_FLASH],
    ['google/gemini-3.5-flash-lite', GEMINI_3_5_FLASH_LITE],
  ],
  languageModels: (apiKey) => {
    const provider = createOpenRouter({ apiKey });
    // Usage accounting: cached-token counts come back with every reply, so credits are priced right. `models`:
    // OpenRouter tries the fallbacks itself when the primary errors or is rate-limited (R3.3). BUILDER-ENHANCEMENTS
    // EN12: with the run's `hosts`, a call goes first to the host that served the run's last one (`provider.order`,
    // fallbacks allowed), where its prompt cache is; OpenRouter's own stickiness let a 2026-11-09 store build hop hosts.
    return (modelId, { fallbacks = [], routing, hosts } = {}) => {
      const model = provider(modelId, {
        usage: { include: true },
        ...(fallbacks.length > 0 ? { models: [modelId, ...fallbacks] } : {}),
        ...(routing ? { provider: routing } : {}),
      });
      return hosts ? pinnedToHost(model, modelId, routing, hosts) : model;
    };
  },
  // Chat replies wait on the first token; a build step on how fast a long file streams.
  routing: (purpose) =>
    purpose === 'build'
      ? { ...HOST_RULES, preferred_max_latency: { p90: 5 }, preferred_min_throughput: { p50: 50 } }
      : { ...HOST_RULES, preferred_max_latency: { p90: 3 } },
  providerOptions: (effort) => (effort ? { openrouter: { reasoning: { effort } } } : undefined),
  conversationHeaders: () => ({}),
  openAiCompatible: {
    baseURL: 'https://openrouter.ai/api/v1/',
    reasoningParams: (effort) => ({ reasoning: { effort } }),
    routingParam: 'provider',
    usageParams: { usage: { include: true } },
  },
};
