import { generateText } from 'ai';
import { answerTokens } from '../../ai/model-catalog';
import type { ModelFactory } from '../../ai/model.factory';
import type { LlmUsage } from '../../ai/types';
import { usageFromStep } from '../../ai/usage-from-step';
import { parseRoute, ROUTER_PROMPT } from './lanes';

/**
 * CHAT-BUILDER-PLAN Y2.1: one router call on the utility model. `routed` is null when the answer can't be read.
 * Shared by the runner and `ai:route-eval` (Y1.6), so the test set runs the exact call owners get.
 */
export async function callRouter(
  models: ModelFactory,
  text: string,
  headers?: Record<string, string>,
): Promise<{
  routed: ReturnType<typeof parseRoute>;
  usage: LlmUsage;
  modelId: string;
  /** What the provider billed, when it says (OpenRouter's usage accounting). */
  billedUsd: number | null;
}> {
  const resolved = models.create('utility');
  const result = await generateText({
    model: resolved.model,
    instructions: ROUTER_PROMPT,
    prompt: text.slice(0, 2_000),
    maxOutputTokens: answerTokens(resolved.modelId, 300),
    providerOptions: resolved.providerOptions,
    maxRetries: 1,
    ...(headers ? { headers } : {}),
    abortSignal: AbortSignal.timeout(10_000),
  });
  const billed = (result.providerMetadata?.openrouter as { usage?: { cost?: unknown } } | undefined)
    ?.usage?.cost;
  return {
    routed: parseRoute(result.text),
    usage: usageFromStep(result, resolved.modelId),
    modelId: resolved.modelId,
    billedUsd: typeof billed === 'number' ? billed : null,
  };
}
