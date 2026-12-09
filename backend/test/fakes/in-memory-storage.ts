import { Readable } from 'node:stream';
import { assertScopedPrefix } from '../../src/storage/storage.service';

/**
 * Drop-in replacement for `StorageService` in tests (B1.8.3) — an in-memory bucket instead of R2/RustFS.
 * Use with `.overrideProvider(StorageService).useValue(new InMemoryStorageService())`.
 */
export class InMemoryStorageService {
  private readonly objects = new Map<string, { body: Buffer; contentType: string }>();

  private key(bucket: string, key: string): string {
    return `${bucket}/${key}`;
  }

  async putObject(
    bucket: 'assets' | 'sites',
    key: string,
    body: Buffer | Uint8Array | string,
    contentType: string,
  ): Promise<void> {
    this.objects.set(this.key(bucket, key), { body: Buffer.from(body), contentType });
  }

  async deleteObject(bucket: 'assets' | 'sites', key: string): Promise<void> {
    this.objects.delete(this.key(bucket, key));
  }

  async getObjectStream(bucket: 'assets' | 'sites', key: string): Promise<Readable> {
    const object = this.objects.get(this.key(bucket, key));
    if (!object) {
      throw new Error(`Object not found: ${bucket}/${key}`);
    }
    return Readable.from(object.body);
  }

  async headObject(bucket: 'assets' | 'sites', key: string) {
    const object = this.objects.get(this.key(bucket, key));
    if (!object) {
      throw new Error(`Object not found: ${bucket}/${key}`);
    }
    return { ContentLength: object.body.length, ContentType: object.contentType };
  }

  async presignPut(bucket: 'assets' | 'sites', key: string): Promise<string> {
    return `https://fake-storage.test/${bucket}/${key}`;
  }

  async presignPost(bucket: 'assets' | 'sites', key: string) {
    return { url: `https://fake-storage.test/${bucket}`, fields: { key } };
  }

  async deletePrefix(bucket: 'assets' | 'sites', prefix: string): Promise<void> {
    assertScopedPrefix(prefix);
    for (const objectKey of this.objects.keys()) {
      if (objectKey.startsWith(this.key(bucket, prefix))) {
        this.objects.delete(objectKey);
      }
    }
  }

  async listFolders(bucket: 'assets' | 'sites', prefix: string): Promise<string[]> {
    const start = this.key(bucket, prefix);
    const folders = new Set<string>();
    for (const objectKey of this.objects.keys()) {
      if (objectKey.startsWith(start)) {
        const rest = objectKey.slice(start.length);
        if (rest.includes('/')) {
          folders.add(rest.slice(0, rest.indexOf('/')));
        }
      }
    }
    return [...folders];
  }

  async prefixUsage(
    bucket: 'assets' | 'sites',
    prefix: string,
  ): Promise<{ objects: number; bytes: number }> {
    let objects = 0;
    let bytes = 0;
    for (const [objectKey, object] of this.objects) {
      if (objectKey.startsWith(this.key(bucket, prefix))) {
        objects += 1;
        bytes += object.body.length;
      }
    }
    return { objects, bytes };
  }

  /** Every stored key as `<bucket>/<key>` (tests only). */
  keys(): string[] {
    return [...this.objects.keys()];
  }

  publicUrl(key: string): string {
    return `https://fake-assets.test/${key}`;
  }

  clear(): void {
    this.objects.clear();
  }
}
