import type { StockPhoto } from '@repo/shared/assets';
import { Inject, Injectable, Logger } from '@nestjs/common';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../redis/redis.module';
import { AppConfigService } from '../config/app-config.service';

const CACHE_TTL_SECONDS = 24 * 60 * 60;
/** Stop calling the live API once fewer than this many requests remain in the current Pexels window
 * (B6.4.1) — callers fall back to whatever's cached. */
const RATE_LIMIT_FLOOR = 5;
const PEXELS_API_BASE = 'https://api.pexels.com/v1';
/** B14.1.3: the only host `fetchForImport`'s image-bytes fetch is allowed to hit — Pexels' own API response
 * decides the exact URL, but never the host, so a compromised/spoofed response can't turn this into an SSRF
 * primitive against internal services. */
const PEXELS_IMAGE_HOST = 'images.pexels.com';

interface PexelsSearchParams {
  query: string;
  orientation?: 'landscape' | 'portrait' | 'square';
  size?: 'small' | 'medium' | 'large';
}

export interface PexelsSearchResult {
  items: StockPhoto[];
  /** True when this came from cache, or the live call was skipped because the rate limit is nearly spent. */
  degraded: boolean;
}

interface PexelsApiPhoto {
  id: number;
  width: number;
  height: number;
  avg_color: string;
  alt: string | null;
  photographer: string;
  photographer_url: string;
  url: string;
  src: { large: string; medium: string };
}

/** SITE-IMAGES-PLAN J2.2: a Pexels image URL resized by Pexels' CDN (the site CSP allows `images.pexels.com`). */
export function pexelsSizedUrl(imageUrl: string, width: number): string {
  const url = new URL(imageUrl);
  url.search = '';
  url.searchParams.set('auto', 'compress');
  url.searchParams.set('cs', 'tinysrgb');
  url.searchParams.set('w', String(width));
  return url.toString();
}

/** J4.2: the photo id in a Pexels link: a photo page (`pexels.com/photo/<slug>-<id>/`, any language prefix) or an
 * image URL (`images.pexels.com/photos/<id>/…`). Null for anything else. */
export function pexelsPhotoId(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (host === PEXELS_IMAGE_HOST) {
    return /^\/photos\/(\d+)\//.exec(url.pathname)?.[1] ?? null;
  }
  if (host === 'pexels.com' || host === 'www.pexels.com') {
    return /\/photo\/(?:[^/]*-)?(\d+)\/?$/.exec(url.pathname)?.[1] ?? null;
  }
  return null;
}

function cacheKey(params: PexelsSearchParams): string {
  const normalized = `${params.query.trim().toLowerCase()}|${params.orientation ?? ''}|${params.size ?? ''}`;
  return `pexels:search:${normalized}`;
}

function toStockPhoto(photo: PexelsApiPhoto): StockPhoto {
  return {
    id: String(photo.id),
    thumbUrl: photo.src.medium,
    previewUrl: photo.src.large,
    width: photo.width,
    height: photo.height,
    avgColor: photo.avg_color,
    alt: photo.alt ?? '',
    photographer: photo.photographer,
    photographerUrl: photo.photographer_url,
    pexelsUrl: photo.url,
  };
}

/** Thin wrapper over the Pexels search API (B6.4.1): normalized-query Redis cache, and rate-limit
 * self-throttling read from the `X-Ratelimit-Remaining` response header so we degrade before Pexels 429s us. */
@Injectable()
export class PexelsClient {
  private readonly logger = new Logger(PexelsClient.name);
  private remaining: number | null = null;

  constructor(
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly config: AppConfigService,
  ) {}

  async search(params: PexelsSearchParams): Promise<PexelsSearchResult> {
    const key = cacheKey(params);
    const cached = await this.redis.get(key);
    if (cached) {
      return { items: JSON.parse(cached) as StockPhoto[], degraded: false };
    }

    if (this.remaining !== null && this.remaining <= RATE_LIMIT_FLOOR) {
      this.logger.warn(`pexels.rate_limit_floor remaining=${this.remaining}`);
      return { items: [], degraded: true };
    }

    const url = new URL(`${PEXELS_API_BASE}/search`);
    url.searchParams.set('query', params.query);
    url.searchParams.set('per_page', '24');
    if (params.orientation) {
      url.searchParams.set('orientation', params.orientation);
    }
    if (params.size) {
      url.searchParams.set('size', params.size);
    }

    const response = await fetch(url, {
      headers: { Authorization: this.config.get('stock').PEXELS_API_KEY },
    });
    const remainingHeader = response.headers.get('X-Ratelimit-Remaining');
    if (remainingHeader) {
      this.remaining = Number(remainingHeader);
    }
    if (!response.ok) {
      this.logger.error(`pexels.search_failed status=${response.status}`);
      return { items: [], degraded: true };
    }

    const body = (await response.json()) as { photos: PexelsApiPhoto[] };
    const items = body.photos.map(toStockPhoto);
    await this.redis.set(key, JSON.stringify(items), 'EX', CACHE_TTL_SECONDS);
    return { items, degraded: false };
  }

  /** J4.2: one photo's details by id, or null when Pexels doesn't know it (or is unreachable). */
  async getPhoto(stockPhotoId: string): Promise<StockPhoto | null> {
    const response = await fetch(`${PEXELS_API_BASE}/photos/${encodeURIComponent(stockPhotoId)}`, {
      headers: { Authorization: this.config.get('stock').PEXELS_API_KEY },
    }).catch(() => null);
    if (!response?.ok) {
      return null;
    }
    const photo = toStockPhoto((await response.json()) as PexelsApiPhoto);
    return new URL(photo.previewUrl).hostname === PEXELS_IMAGE_HOST ? photo : null;
  }

  /** Metadata plus the large-size original's bytes, for `importStockPhoto` (B6.4.3) to run through the
   * sharp pipeline and record attribution. */
  async fetchForImport(
    stockPhotoId: string,
  ): Promise<{ photo: StockPhoto; buffer: Buffer; contentType: string } | null> {
    const response = await fetch(`${PEXELS_API_BASE}/photos/${stockPhotoId}`, {
      headers: { Authorization: this.config.get('stock').PEXELS_API_KEY },
    });
    if (!response.ok) {
      return null;
    }
    const apiPhoto = (await response.json()) as PexelsApiPhoto;
    const imageUrl = new URL(apiPhoto.src.large);
    if (imageUrl.hostname !== PEXELS_IMAGE_HOST) {
      this.logger.error(`pexels.unexpected_image_host host=${imageUrl.hostname}`);
      return null;
    }
    const imageResponse = await fetch(imageUrl);
    if (!imageResponse.ok) {
      return null;
    }
    const buffer = Buffer.from(await imageResponse.arrayBuffer());
    return {
      photo: toStockPhoto(apiPhoto),
      buffer,
      contentType: imageResponse.headers.get('Content-Type') ?? 'image/jpeg',
    };
  }
}
