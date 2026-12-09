import { z } from 'zod';

/**
 * ORNGBOT-APP-PLAN BA22: the model a bot answers with, picked by its owner: first the provider, then one of its models.
 * `default` is the platform's pick (never named to owners; `AI_MODEL_ASSISTANT` overrides it). Every plan with a bot may
 * pick any of them: answers are charged at the model's real cost on OpenRouter, and the daily cap stays as the owner set
 * it (BA22.0). No screen states a cost per answer (BA22.11): it depends on how much of the bot's memory an answer
 * reads. Each model is labelled by its tier instead. The ids are OpenRouter's, checked on
 * https://openrouter.ai/api/v1/models (2026-11-01); each has a priced entry in the backend's OpenRouter catalog.
 */
export const AssistantProviderSchema = z.enum(['default', 'openai', 'anthropic', 'google', 'xai']);
export type AssistantProvider = z.infer<typeof AssistantProviderSchema>;

export const AssistantModelTierSchema = z.enum(['most-capable', 'balanced', 'fast']);
export type AssistantModelTier = z.infer<typeof AssistantModelTierSchema>;

export const ASSISTANT_MODEL_TIER_LABELS: Record<AssistantModelTier, string> = {
  'most-capable': 'Most capable',
  balanced: 'Balanced',
  fast: 'Fastest',
};

export const ASSISTANT_PROVIDERS: readonly { key: AssistantProvider; label: string }[] = [
  { key: 'default', label: 'Default' },
  { key: 'openai', label: 'OpenAI' },
  { key: 'anthropic', label: 'Anthropic' },
  { key: 'google', label: 'Google' },
  { key: 'xai', label: 'SpaceXAI' },
];

/** The other providers' models, by provider, most capable first. Default's two are `ASSISTANT_DEFAULT_MODELS`. */
export const ASSISTANT_MODEL_IDS = [
  'openai/gpt-6-astra',
  'openai/gpt-6.1-sol',
  'openai/gpt-6-luna',
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5.5',
  'anthropic/claude-haiku-5.5',
  'google/gemini-4-argon',
  'google/gemini-3.8-flash',
  'google/gemini-3.5-flash-lite',
  'x-ai/grok-4.7',
  'x-ai/grok-4.3',
] as const;

/**
 * ORNGBOT-PRICING-PLAN BP0.13, BP0.18: the platform's own two models, under "Default". `default` is Fast, what every bot
 * starts on (existing bots included); `default-capable` is Most capable. Neither is named to owners. Both are open to
 * every plan, Free included (BP0.19); other providers need a paid plan.
 */
export const ASSISTANT_DEFAULT_MODEL_IDS = ['default', 'default-capable'] as const;
export const AssistantDefaultModelSchema = z.enum(ASSISTANT_DEFAULT_MODEL_IDS);
export type AssistantDefaultModel = z.infer<typeof AssistantDefaultModelSchema>;

export const ASSISTANT_DEFAULT_MODELS: readonly {
  id: AssistantDefaultModel;
  label: string;
  tier: AssistantModelTier;
}[] = [
  { id: 'default', label: 'Fast', tier: 'fast' },
  { id: 'default-capable', label: 'Most capable', tier: 'most-capable' },
];

/** True for Default's two models, which every plan may use. */
export function isDefaultAssistantModel(model: string | null | undefined): boolean {
  return model === 'default' || model === 'default-capable';
}

/** A bot's model: one of Default's two, or one of the listed OpenRouter ids. */
export const AssistantModelSchema = z.enum([
  ...ASSISTANT_DEFAULT_MODEL_IDS,
  ...ASSISTANT_MODEL_IDS,
]);
export type AssistantModel = z.infer<typeof AssistantModelSchema>;

export const AssistantModelOptionSchema = z.object({
  id: z.enum(ASSISTANT_MODEL_IDS),
  provider: AssistantProviderSchema.exclude(['default']),
  label: z.string(),
  tier: AssistantModelTierSchema,
});
export type AssistantModelOption = z.infer<typeof AssistantModelOptionSchema>;

export const ASSISTANT_MODELS: readonly AssistantModelOption[] = [
  { id: 'openai/gpt-6-astra', provider: 'openai', label: 'GPT-6 Astra', tier: 'most-capable' },
  { id: 'openai/gpt-6.1-sol', provider: 'openai', label: 'GPT-6.1 Sol', tier: 'balanced' },
  { id: 'openai/gpt-6-luna', provider: 'openai', label: 'GPT-6 Luna', tier: 'fast' },
  {
    id: 'anthropic/claude-opus-5.5',
    provider: 'anthropic',
    label: 'Claude Opus 5.5',
    tier: 'most-capable',
  },
  {
    id: 'anthropic/claude-sonnet-5.5',
    provider: 'anthropic',
    label: 'Claude Sonnet 5.5',
    tier: 'balanced',
  },
  {
    id: 'anthropic/claude-haiku-5.5',
    provider: 'anthropic',
    label: 'Claude Haiku 5.5',
    tier: 'fast',
  },
  {
    id: 'google/gemini-4-argon',
    provider: 'google',
    label: 'Gemini 4 Argon',
    tier: 'most-capable',
  },
  {
    id: 'google/gemini-3.8-flash',
    provider: 'google',
    label: 'Gemini 3.8 Flash',
    tier: 'balanced',
  },
  {
    id: 'google/gemini-3.5-flash-lite',
    provider: 'google',
    label: 'Gemini 3.5 Flash Lite',
    tier: 'fast',
  },
  { id: 'x-ai/grok-4.7', provider: 'xai', label: 'Grok 4.7', tier: 'most-capable' },
  { id: 'x-ai/grok-4.3', provider: 'xai', label: 'Grok 4.3', tier: 'fast' },
];

/** The provider a bot's model belongs to: `default` for Default's two models or an id no longer listed. */
export function assistantProviderOf(model: string): AssistantProvider {
  return ASSISTANT_MODELS.find((option) => option.id === model)?.provider ?? 'default';
}

/** The picker's one note: no numbers, since an answer's cost depends on how much memory it reads (BA22.11). */
export const ASSISTANT_MODEL_NOTE =
  'Larger models use more credits for each answer, so the daily cap lasts for fewer answers.';
