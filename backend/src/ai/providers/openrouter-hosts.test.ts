import { APICallError } from '@ai-sdk/provider';
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
} from '@ai-sdk/provider';
import { describe, expect, it } from 'vitest';
import { HostPins } from '../host-pins';
import { hostSlug, pinnedToHost } from './openrouter-hosts';

const ROUTING = { data_collection: 'deny', ignore: ['morph'] };

const finish = (host: string): LanguageModelV4StreamPart => ({
  type: 'finish',
  finishReason: { unified: 'stop', raw: 'stop' },
  usage: {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  },
  providerMetadata: { openrouter: { provider: host } },
});

function fakeModel(hosts: (string | Error)[]) {
  const sent: LanguageModelV4CallOptions[] = [];
  const model = {
    specificationVersion: 'v4',
    provider: 'openrouter',
    modelId: 'z-ai/glm-5.3',
    supportedUrls: {},
    doGenerate: () => Promise.reject(new Error('unused')),
    doStream: (options: LanguageModelV4CallOptions) => {
      sent.push(options);
      const next = hosts.shift()!;
      if (next instanceof Error) {
        return Promise.reject(next);
      }
      return Promise.resolve({
        stream: new ReadableStream<LanguageModelV4StreamPart>({
          start(controller) {
            controller.enqueue({ type: 'response-metadata', modelId: 'z-ai/glm-5.3-20261001' });
            controller.enqueue(finish(next));
            controller.close();
          },
        }),
      });
    },
  } as unknown as LanguageModelV4;
  return { model, sent };
}

async function drain(model: LanguageModelV4) {
  const { stream } = await model.doStream({ prompt: [] });
  const reader = stream.getReader();
  const rest = async (): Promise<void> => ((await reader.read()).done ? undefined : rest());
  await rest();
}

const order = (options: LanguageModelV4CallOptions) =>
  (options.providerOptions?.openrouter?.provider as Record<string, unknown> | undefined) ?? null;

describe('EN12 one host per run', () => {
  it('routes the first call as usual, then keeps the run on the host that served it', async () => {
    const { model, sent } = fakeModel(['Amazon Bedrock', 'Amazon Bedrock']);
    const pinned = pinnedToHost(model, 'z-ai/glm-5.3', ROUTING, new HostPins().scoped('build'));
    await drain(pinned);
    await drain(pinned);
    expect(order(sent[0]!)).toBeNull();
    // The host rules stay (data_collection deny), with the host first and fallbacks allowed.
    expect(order(sent[1]!)).toEqual({
      ...ROUTING,
      order: ['amazon-bedrock'],
      allow_fallbacks: true,
    });
  });

  it('drops the pin when the pinned request is refused, and sends it once more as usual', async () => {
    const refused = new APICallError({
      message: 'bad provider',
      url: 'https://openrouter.ai/api/v1/chat/completions',
      requestBodyValues: {},
      statusCode: 400,
      isRetryable: false,
    });
    const { model, sent } = fakeModel(['Fireworks', refused, 'Together', 'Together']);
    const pinned = pinnedToHost(model, 'z-ai/glm-5.3', ROUTING, new HostPins().scoped('build'));
    await drain(pinned);
    await drain(pinned);
    expect(order(sent[1]!)?.order).toEqual(['fireworks']);
    expect(order(sent[2]!)).toBeNull();
    await drain(pinned);
    expect(order(sent[3]!)?.order).toEqual(['together']);
  });

  it('keeps purposes apart', async () => {
    const pins = new HostPins();
    pins.scoped('chat').set('z-ai/glm-5.3', 'wafer');
    expect(pins.scoped('build').get('z-ai/glm-5.3')).toBeUndefined();
  });

  it('turns OpenRouter host names into slugs', () => {
    expect(hostSlug('Amazon Bedrock')).toBe('amazon-bedrock');
    expect(hostSlug('Z.AI')).toBe('z-ai');
    expect(hostSlug('Google')).toBe('google-vertex');
    expect(hostSlug('Sail Research')).toBe('sail-research');
  });
});
