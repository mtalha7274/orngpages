import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import { estimateTokens } from './estimate-tokens';
import { AI_PROVIDER } from './providers/active';
import { AppConfigService } from '../config/app-config.service';
import { LlmError, type LlmUsage } from './types';

/** `text-embedding-3-small`'s size; the `assistant_passages.embedding` column matches it. */
export const EMBEDDING_DIMENSIONS = 1536;
/** Its price per input token, for when the provider doesn't report what it billed ($0.02 a million). */
const USD_PER_TOKEN = 0.02 / 1_000_000;
const TIMEOUT_MS = 30_000;

export interface EmbeddingResult {
  vectors: number[][];
  usage: LlmUsage;
  model: string;
}

/**
 * ORNGBOT-APP-PLAN BA11.5 (decision BA0.7): text to vectors through the active provider's OpenAI-compatible
 * `/embeddings` endpoint (OpenRouter), like every other model call in `backend/src/ai`. Callers record the usage in
 * `ai_usages` and charge it.
 */
@Injectable()
export class EmbeddingsProvider {
  private made: { key: string; client: OpenAI } | null = null;

  constructor(private readonly config: AppConfigService) {}

  /** Made again when the key changes (OPEN-SOURCE-PLAN OS2.2: a self-hosted owner's Keys page). */
  private get client(): OpenAI {
    const key = this.config.get('ai').AI_API_KEY ?? 'unset';
    if (this.made?.key !== key) {
      this.made = {
        key,
        client: new OpenAI({
          apiKey: key,
          baseURL: AI_PROVIDER.openAiCompatible.baseURL,
          maxRetries: 1,
        }),
      };
    }
    return this.made.client;
  }

  get model(): string {
    return this.config.get('ai').AI_MODEL_EMBEDDING;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<EmbeddingResult> {
    const { AI_FAKE_MODEL, AI_API_KEY } = this.config.get('ai');
    if (AI_FAKE_MODEL || !AI_API_KEY) {
      throw new LlmError('PROVIDER_UNAVAILABLE', 'Embeddings need AI_API_KEY (and no fake model).');
    }
    const model = this.model;
    const response = await this.client.embeddings.create(
      { model, input: texts, encoding_format: 'float' },
      { signal, timeout: TIMEOUT_MS },
    );
    const vectors = response.data
      .toSorted((a, b) => a.index - b.index)
      .map((item) => item.embedding);
    if (vectors.length !== texts.length || vectors.some((v) => v.length !== EMBEDDING_DIMENSIONS)) {
      throw new LlmError('UNKNOWN', `The embedder returned an unexpected shape (${model}).`);
    }
    const tokens =
      response.usage?.prompt_tokens ?? texts.reduce((sum, text) => sum + estimateTokens(text), 0);
    const estimatedUsd = tokens * USD_PER_TOKEN;
    const billed = (response.usage as { cost?: unknown } | undefined)?.cost;
    const billedUsd = typeof billed === 'number' ? billed : null;
    return {
      vectors,
      model,
      usage: {
        inputTokens: tokens,
        outputTokens: 0,
        cachedTokens: 0,
        costUsd: billedUsd ?? estimatedUsd,
        estimatedUsd,
        billedUsd,
        generationId: (response as { id?: string }).id ?? null,
      },
    };
  }
}
