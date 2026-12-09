import { Injectable } from '@nestjs/common';
import { StorageService } from '../storage/storage.service';

interface CachedFile {
  body: Buffer;
  contentType: string;
  /** Served from memory (for the cache hit-ratio metric). */
  fromCache?: boolean;
}

const MAX_CACHE_BYTES = 100 * 1024 * 1024;

/** In-memory LRU keyed `{deploymentId}/{path}`, 100 MB cap (B10.3.4). Insertion order doubles as recency:
 * a re-fetched key is deleted and re-added so it sorts last, and eviction always drops the first (oldest)
 * entry — a `Map` preserves insertion order, so this needs no separate tracking structure. */
@Injectable()
export class SiteFileCacheService {
  private readonly cache = new Map<string, CachedFile>();
  private bytesUsed = 0;

  constructor(private readonly storage: StorageService) {}

  async get(deploymentId: string, storagePrefix: string, path: string): Promise<CachedFile | null> {
    const key = `${deploymentId}/${path}`;
    const cached = this.cache.get(key);
    if (cached) {
      this.cache.delete(key);
      this.cache.set(key, cached);
      return { ...cached, fromCache: true };
    }

    let head: Awaited<ReturnType<StorageService['headObject']>>;
    try {
      head = await this.storage.headObject('sites', `${storagePrefix}${path}`);
    } catch {
      return null;
    }
    const stream = await this.storage.getObjectStream('sites', `${storagePrefix}${path}`);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(chunk as Buffer);
    }
    const body = Buffer.concat(chunks);
    const contentType = head.ContentType ?? 'application/octet-stream';
    this.set(key, { body, contentType });
    return { body, contentType };
  }

  private set(key: string, file: CachedFile): void {
    this.bytesUsed += file.body.byteLength;
    this.cache.set(key, file);
    for (const [oldestKey, oldestFile] of this.cache) {
      if (this.bytesUsed <= MAX_CACHE_BYTES) {
        break;
      }
      this.cache.delete(oldestKey);
      this.bytesUsed -= oldestFile.body.byteLength;
    }
  }
}
