import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
  SharedV4ProviderMetadata,
} from '@ai-sdk/provider';
// `ai` is a runtime dependency; `@ai-sdk/provider` is types only (not in the production image).
import { APICallError } from 'ai';
import type { HostPin } from '../host-pins';

/**
 * OpenRouter names the host that served a call by its display name ("Amazon Bedrock"), while `provider.order` takes
 * its slug ("amazon-bedrock"). Most slugs are the name in lower case with spaces and dots as hyphens; these aren't
 * (https://openrouter.ai/api/v1/providers, checked 2026-11-09).
 */
const SLUGS: Record<string, string> = {
  'moonshot ai': 'moonshotai',
  paretoalpha: 'pareto-alpha',
  'voyageai by mongodb': 'voyageai',
  'claude platform on aws': 'claude-on-aws',
  google: 'google-vertex',
  'mancer 2': 'mancer',
  'thinking machines': 'thinkingmachines',
  'ant digital': 'antdigital',
  'sakana ai': 'sakana',
  openinference: 'open-inference',
  aionlabs: 'aion-labs',
  inferencenet: 'inference-net',
  atlascloud: 'atlas-cloud',
};

/** The slug `provider.order` takes for a host OpenRouter reported by name. */
export function hostSlug(name: string): string {
  const lower = name.trim().toLowerCase();
  return SLUGS[lower] ?? lower.replace(/[\s.]+/g, '-');
}

/** The host that served a call, from OpenRouter's response metadata. */
export function servedBy(metadata: SharedV4ProviderMetadata | undefined): string | null {
  const host = metadata?.openrouter?.provider;
  return typeof host === 'string' && host.trim() ? hostSlug(host) : null;
}

/** The call with the host first: the host rules stay (data_collection deny, quantizations, ignore, latency), and
 * `allow_fallbacks` lets OpenRouter route as usual when that host errors or is down. */
export function pinnedCall(
  options: LanguageModelV4CallOptions,
  routing: Record<string, unknown> | undefined,
  host: string,
): LanguageModelV4CallOptions {
  const openrouter = options.providerOptions?.openrouter ?? {};
  return {
    ...options,
    providerOptions: {
      ...options.providerOptions,
      openrouter: {
        ...openrouter,
        provider: { ...routing, order: [host], allow_fallbacks: true },
      },
    },
  };
}

/**
 * BUILDER-ENHANCEMENTS EN12: keeps a run's calls of one model on the host that answered the last one, so each call
 * reads the run's prefix from that host's prompt cache instead of paying for it again on another (an uncached call
 * costs about five times a cached one). The first call routes as usual. A call that fails or is cut off (the
 * first-chunk watchdog's resend included) loses the pin, so the next one routes as usual and pins wherever it lands.
 * A pinned request the API refuses outright is sent once more without the pin (one it may retry, the SDK retries
 * unpinned). An answer from a fallback model (R3.3's `models`) doesn't pin: that host may not serve this model.
 */
export function pinnedToHost(
  model: LanguageModelV4,
  modelId: string,
  routing: Record<string, unknown> | undefined,
  pin: HostPin,
): LanguageModelV4 {
  /** The pin is taken while a call runs and given back only by a clean answer. */
  const take = () => {
    const host = pin.get(modelId);
    pin.clear(modelId);
    return host;
  };
  const keep = (metadata: SharedV4ProviderMetadata | undefined, served: string | undefined) => {
    const host = servedBy(metadata);
    if (host && (!served || served.startsWith(modelId))) {
      pin.set(modelId, host);
    }
  };
  const call = async <T>(
    options: LanguageModelV4CallOptions,
    run: (options: LanguageModelV4CallOptions) => PromiseLike<T>,
  ): Promise<T> => {
    const host = take();
    if (!host) {
      return run(options);
    }
    try {
      return await run(pinnedCall(options, routing, host));
    } catch (error) {
      if (options.abortSignal?.aborted || (APICallError.isInstance(error) && error.isRetryable)) {
        throw error;
      }
      return run(options);
    }
  };
  return {
    specificationVersion: 'v4',
    provider: model.provider,
    modelId: model.modelId,
    supportedUrls: model.supportedUrls,
    doGenerate: async (options) => {
      const result = await call(options, (sent) => model.doGenerate(sent));
      if (result.finishReason.unified !== 'error') {
        keep(result.providerMetadata, result.response?.modelId);
      }
      return result;
    },
    doStream: async (options) => {
      const result = await call(options, (sent) => model.doStream(sent));
      let served: string | undefined;
      return {
        ...result,
        stream: result.stream.pipeThrough(
          new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
            transform: (part, out) => {
              if (part.type === 'response-metadata' && part.modelId) {
                served = part.modelId;
              } else if (part.type === 'finish' && part.finishReason.unified !== 'error') {
                keep(part.providerMetadata, served);
              }
              out.enqueue(part);
            },
          }),
        ),
      };
    },
  };
}
