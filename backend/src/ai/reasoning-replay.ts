import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  SharedV4ProviderOptions,
} from '@ai-sdk/provider';

/**
 * Model makers whose hosts refuse a tool-call turn sent back without its signed reasoning (Anthropic's thinking
 * blocks, Google's thought signatures). Their reasoning is replayed as the SDK sends it.
 */
const SIGNED_REASONING_PREFIXES = ['anthropic/', 'google/'];

/** The model's reasoning must be sent back with its own earlier turns. */
export function replaysReasoning(modelId: string): boolean {
  return SIGNED_REASONING_PREFIXES.some((prefix) => modelId.startsWith(prefix));
}

/** Provider options without the OpenRouter `reasoning_details` an assistant turn carries. */
function withoutDetails(
  options: SharedV4ProviderOptions | undefined,
): SharedV4ProviderOptions | undefined {
  const openrouter = options?.openrouter;
  if (!openrouter || !('reasoning_details' in openrouter)) {
    return options;
  }
  const { reasoning_details: _dropped, ...rest } = openrouter;
  return { ...options, openrouter: rest };
}

/**
 * BUILDER-ENHANCEMENTS J3: a call's prompt without the reasoning of the model's earlier turns. The AI SDK sends every
 * step's reasoning back in the next step (as reasoning parts, and as OpenRouter's `reasoning_details` on the tool
 * calls), so a first build's 20k tokens of thinking rode along in every later call of the run (the dating app,
 * 2026-11-09). Dropping all of it, rather than all but the newest, keeps each call's prompt an exact prefix of the
 * next one, so the host's prompt cache still holds (EN12's host pins keep the run on that host).
 */
export function withoutPastReasoning(
  options: LanguageModelV4CallOptions,
): LanguageModelV4CallOptions {
  let changed = false;
  const prompt = options.prompt.map((message) => {
    if (message.role !== 'assistant') {
      return message;
    }
    const content = message.content.flatMap((part) => {
      if (part.type === 'reasoning' || part.type === 'reasoning-file') {
        changed = true;
        return [];
      }
      const providerOptions = withoutDetails(part.providerOptions);
      if (providerOptions === part.providerOptions) {
        return [part];
      }
      changed = true;
      return [{ ...part, providerOptions }];
    });
    const providerOptions = withoutDetails(message.providerOptions);
    if (providerOptions !== message.providerOptions) {
      changed = true;
    }
    return { ...message, content, providerOptions };
  });
  return changed ? { ...options, prompt } : options;
}

/** J3: every call to this model goes out without the reasoning of its earlier turns (unless the model needs it). */
export function noReasoningReplay(model: LanguageModelV4, modelId: string): LanguageModelV4 {
  if (replaysReasoning(modelId)) {
    return model;
  }
  return {
    specificationVersion: 'v4',
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: (options) => model.doGenerate(withoutPastReasoning(options)),
    doStream: (options) => model.doStream(withoutPastReasoning(options)),
  };
}
