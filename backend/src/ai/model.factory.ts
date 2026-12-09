import { Injectable, Logger } from '@nestjs/common';
import type { LanguageModelV4, SharedV4ProviderOptions as ProviderOptions } from '@ai-sdk/provider';
import type { LanguageModel } from 'ai';
import { AppConfigService } from '../config/app-config.service';
import { textOnly, withFallback } from './fallback-model';
import { withFirstChunkWatchdog } from './first-chunk-watchdog';
import {
  effortFor,
  modelLimits,
  modelSupportsVision,
  reasoningRequired,
  samplingFor,
} from './model-catalog';
import type { HostPins } from './host-pins';
import { AI_PROVIDER } from './providers/active';
import { ModelRouter } from './model-router';
import { noReasoningReplay } from './reasoning-replay';
import { scriptedModel } from './scripted-model';

/** `chat` serves the quick and ask lanes, `build` the build lane (AI-COST-PLAN Q2), `utility` titles and summaries,
 * `planner` the first build's brief (FOLLOW-THROUGH-PLAN T6), `vision` turns with images when the text models can't
 * see them, `review` the visual check's reviewer (BUILDER-QUALITY-PLAN BQ6.3). */
export type ChatModelPurpose = 'chat' | 'build' | 'utility' | 'planner' | 'vision' | 'review';

export interface ResolvedModel {
  model: LanguageModel;
  modelId: string;
  maxOutputTokens: number;
  /** Retries on 429/5xx with exponential backoff (2s, 4s, 8s, 16s), enough to ride out a short rate limit. */
  maxRetries: number;
  /** Passed to every call with this model (the reasoning effort, when configured). */
  providerOptions: ProviderOptions | undefined;
  /** Chat attachments go in as images only when the model can see them (B6.6.2). */
  supportsVision: boolean;
  /** AGENT-QUALITY-PLAN AQ2.1: the model maker's recommended sampling (GLM 5.3: temperature 1, top_p 0.95), sent
   * with every agent call; undefined leaves it to the host. */
  temperature?: number;
  topP?: number;
}

/** Headers for every call of one chat, so the provider reuses its prompt cache (Q1.5). */
export function conversationHeaders(conversationId: string): Record<string, string> {
  return AI_PROVIDER.conversationHeaders(conversationId);
}

export interface CreateModelOptions {
  /** Called for every HTTP request to the provider, retries and fallback calls included (Q1.4). */
  onRequest?: () => void;
  /** FOLLOW-THROUGH-PLAN T7.3: whether a call that hears nothing for 20 s may be resent (the turn has time and
   * budget left). Every streamed call is watched unless this says no. */
  canResend?: () => boolean;
  /** BUILDER-ENHANCEMENTS EN12: the run's host pins, so this purpose's calls stay on the host that served the last one
   * (its prompt cache). One per run; leave it out for one-off calls. */
  hosts?: HostPins;
}

/** Q4.2: a batch rewrite of several section files doesn't fit in 8k. AGENT-QUALITY-PLAN AQ2.3: a must-reason model's
 * thinking shares this budget with the answer, so with build reasoning at `high` a whole-site `write_files` needs
 * room on top (Z.ai: "set max_tokens generously"). Only what's generated is billed; the model's own limit caps it. */
const BUILD_MAX_OUTPUT_TOKENS = 65_536;
/** AQ2.3: was 8k; at `medium` reasoning a quick edit's thinking alone could take most of that. */
const DEFAULT_MAX_OUTPUT_TOKENS = 16_384;
/** Counts provider requests: every `doStream`/`doGenerate` is one billed request, whether it's the first try, an
 * SDK retry or a fallback. */
function counted(model: LanguageModelV4, onRequest: () => void): LanguageModelV4 {
  return {
    specificationVersion: 'v4',
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: (options) => {
      onRequest();
      return model.doGenerate(options);
    },
    doStream: (options) => {
      onRequest();
      return model.doStream(options);
    },
  };
}

/**
 * A3.1: the only place an AI SDK `LanguageModel` is created, from the active provider plugin
 * (`providers/active.ts`). The stable system blocks come first so repeated calls hit the provider's prompt cache.
 */
@Injectable()
export class ModelFactory {
  private made: { key: string; models: ReturnType<typeof AI_PROVIDER.languageModels> } | null =
    null;

  constructor(
    private readonly config: AppConfigService,
    private readonly router: ModelRouter,
  ) {
    const { AI_API_KEY, AI_FAKE_MODEL } = this.config.get('ai');
    // A self-hosted owner may set it on the Keys page instead (OS2.2), read after this runs.
    if (!AI_API_KEY && !AI_FAKE_MODEL && !this.config.get('core').SINGLE_OWNER) {
      new Logger(ModelFactory.name).warn(
        `AI_API_KEY is not set (${AI_PROVIDER.label}, ${AI_PROVIDER.consoleUrl}): every AI reply will fail.`,
      );
    }
  }

  /** Made again when the key changes (OPEN-SOURCE-PLAN OS2.2: a self-hosted owner's Keys page). */
  private get languageModel(): ReturnType<typeof AI_PROVIDER.languageModels> {
    const key = this.config.get('ai').AI_API_KEY ?? '';
    if (this.made?.key !== key) {
      this.made = { key, models: AI_PROVIDER.languageModels(key) };
    }
    return this.made.models;
  }

  create(purpose: ChatModelPurpose, options: CreateModelOptions = {}): ResolvedModel {
    const config = this.config.get('ai');
    if (config.AI_FAKE_MODEL) {
      return scriptedModel(purpose);
    }
    const modelId = this.router.route(purpose);
    const fallbackId = this.router.fallback(purpose);
    const hasFallback = Boolean(fallbackId) && fallbackId !== modelId;
    const fallbackSeesImages = hasFallback && modelSupportsVision(fallbackId);
    const routing = this.routing(purpose);
    const hosts = options.hosts?.scoped(purpose);
    const wrap = (id: string, fallbacks?: string[]) => {
      // BUILDER-ENHANCEMENTS J3: no call re-sends the reasoning of the run's earlier steps.
      const model = noReasoningReplay(this.languageModel(id, { fallbacks, routing, hosts }), id);
      return withFirstChunkWatchdog(options.onRequest ? counted(model, options.onRequest) : model, {
        canRetry: options.canResend,
      });
    };
    return this.resolved(
      purpose,
      modelId,
      hasFallback
        ? // R3.3: the provider fails over by itself where it can (only to a model that sees the same images);
          // our wrapper also catches what reaches us, and strips images for a text-only fallback.
          withFallback(wrap(modelId, fallbackSeesImages ? [fallbackId] : []), wrap(fallbackId), {
            fallbackSeesImages,
          })
        : wrap(modelId),
    );
  }

  /**
   * R3.3: the lane's fallback model on its own, for a retry after the primary came back empty or stopped with the
   * site unfinished. Null when the lane has no fallback.
   */
  createFallback(
    purpose: ChatModelPurpose,
    options: CreateModelOptions = {},
  ): ResolvedModel | null {
    if (this.config.get('ai').AI_FAKE_MODEL) {
      return null;
    }
    const modelId = this.router.fallback(purpose);
    if (!modelId || modelId === this.router.route(purpose)) {
      return null;
    }
    // The retry reuses context built for the primary, which may carry images.
    const base = noReasoningReplay(
      this.languageModel(modelId, {
        routing: this.routing(purpose),
        hosts: options.hosts?.scoped(purpose),
      }),
      modelId,
    );
    const model = modelSupportsVision(modelId) ? base : textOnly(base);
    return this.resolved(
      purpose,
      modelId,
      withFirstChunkWatchdog(options.onRequest ? counted(model, options.onRequest) : model, {
        canRetry: options.canResend,
      }),
    );
  }

  /** T7.2: the provider's host rules for this purpose, unless turned off. */
  private routing(purpose: ChatModelPurpose): Record<string, unknown> | undefined {
    return this.config.get('ai').AI_PROVIDER_ROUTING
      ? AI_PROVIDER.routing?.(
          purpose === 'planner' || purpose === 'vision' || purpose === 'review' ? 'chat' : purpose,
        )
      : undefined;
  }

  private resolved(
    purpose: ChatModelPurpose,
    modelId: string,
    model: LanguageModelV4,
  ): ResolvedModel {
    const config = this.config.get('ai');
    // The planner writes prose from a detailed prompt: no reasoning setting is sent, except `low` for a model that
    // must reason (Grok 4.7), whose default effort took the planner past its time limit (2026-10-15).
    const effort =
      purpose === 'planner'
        ? reasoningRequired(modelId)
          ? 'low'
          : undefined
        : purpose === 'build'
          ? config.AI_REASONING_EFFORT_BUILD
          : purpose === 'utility'
            ? config.AI_REASONING_EFFORT_UTILITY
            : config.AI_REASONING_EFFORT;
    return {
      model,
      modelId,
      maxOutputTokens: Math.min(
        modelLimits(modelId).maxOutputTokens,
        purpose === 'build' ? BUILD_MAX_OUTPUT_TOKENS : DEFAULT_MAX_OUTPUT_TOKENS,
      ),
      maxRetries: 4,
      providerOptions: AI_PROVIDER.providerOptions(effort ? effortFor(modelId, effort) : undefined),
      // R2.5: per model, so a text-only model never gets screenshots or image attachments.
      supportsVision:
        purpose === 'utility' || purpose === 'planner'
          ? false
          : config.AI_MODEL_CHAT_VISION && modelSupportsVision(modelId),
      ...samplingFor(modelId),
    };
  }
}
