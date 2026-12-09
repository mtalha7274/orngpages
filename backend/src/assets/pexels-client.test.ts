import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppConfigService } from '../config/app-config.service';
import { PexelsClient } from './pexels-client';

/** In-memory stand-in for the two ioredis commands `PexelsClient` uses. */
class FakeRedis {
  private readonly store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this.store.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    this.store.set(key, value);
  }
}

/** A recorded Pexels `/v1/search` response (B6.7.2) — trimmed to one photo, real field names. */
const FIXTURE_SEARCH_RESPONSE = {
  photos: [
    {
      id: 1_234_567,
      width: 4000,
      height: 3000,
      avg_color: '#3a3a3a',
      alt: 'A swimming pool at dusk',
      photographer: 'Jane Doe',
      photographer_url: 'https://www.pexels.com/@jane-doe',
      url: 'https://www.pexels.com/photo/a-swimming-pool-at-dusk-1234567/',
      src: {
        large: 'https://images.pexels.com/photos/1234567/pexels-photo-1234567.jpeg?w=940',
        medium: 'https://images.pexels.com/photos/1234567/pexels-photo-1234567.jpeg?w=350',
      },
    },
  ],
};

describe('PexelsClient', () => {
  let redis: FakeRedis;
  let client: PexelsClient;
  let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;

  beforeEach(() => {
    redis = new FakeRedis();
    const config = new AppConfigService({ PEXELS_API_KEY: 'test-key' });
    client = new PexelsClient(redis as never, config);
    fetchMock = vi.fn<typeof fetch>();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('maps a recorded search response to StockPhoto[] and caches it', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(FIXTURE_SEARCH_RESPONSE), {
        status: 200,
        headers: { 'X-Ratelimit-Remaining': '199' },
      }),
    );

    const result = await client.search({ query: 'pool' });
    expect(result.degraded).toBe(false);
    expect(result.items).toEqual([
      {
        id: '1234567',
        thumbUrl: FIXTURE_SEARCH_RESPONSE.photos[0]!.src.medium,
        previewUrl: FIXTURE_SEARCH_RESPONSE.photos[0]!.src.large,
        width: 4000,
        height: 3000,
        avgColor: '#3a3a3a',
        alt: 'A swimming pool at dusk',
        photographer: 'Jane Doe',
        photographerUrl: 'https://www.pexels.com/@jane-doe',
        pexelsUrl: 'https://www.pexels.com/photo/a-swimming-pool-at-dusk-1234567/',
      },
    ]);

    // Second call for the same (normalized) query hits the cache — no second fetch.
    const cached = await client.search({ query: '  Pool  ' });
    expect(cached).toEqual({ items: result.items, degraded: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('degrades to empty results without calling Pexels once the rate limit is nearly spent', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(FIXTURE_SEARCH_RESPONSE), {
        status: 200,
        headers: { 'X-Ratelimit-Remaining': '3' },
      }),
    );
    await client.search({ query: 'pool' });

    const result = await client.search({ query: 'spa' });
    expect(result).toEqual({ items: [], degraded: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('degrades gracefully on a non-2xx response instead of throwing', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }));
    const result = await client.search({ query: 'pool' });
    expect(result).toEqual({ items: [], degraded: true });
  });
});
