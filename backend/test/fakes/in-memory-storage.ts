import { readFile, writeFile } from 'node:fs/promises';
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

  async listObjects(
    bucket: 'assets' | 'sites',
    prefix: string,
  ): Promise<{ key: string; size: number }[]> {
    assertScopedPrefix(prefix);
    const start = this.key(bucket, prefix);
    return [...this.objects]
      .filter(([objectKey]) => objectKey.startsWith(start))
      .map(([objectKey, object]) => ({
        key: objectKey.slice(bucket.length + 1),
        size: object.body.length,
      }));
  }

  async getObjectRange(
    bucket: 'assets' | 'sites',
    key: string,
    start: number,
    end: number,
  ): Promise<Buffer> {
    const object = this.objects.get(this.key(bucket, key));
    if (!object) throw new Error(`Object not found: ${bucket}/${key}`);
    return Buffer.from(object.body.subarray(start, end + 1));
  }

  async downloadToFile(bucket: 'assets' | 'sites', key: string, path: string): Promise<void> {
    const object = this.objects.get(this.key(bucket, key));
    if (!object) throw new Error(`Object not found: ${bucket}/${key}`);
    await writeFile(path, object.body);
  }

  private readonly uploads = new Map<
    string,
    { key: string; contentType: string; parts: Map<number, Buffer> }
  >();

  async createMultipart(
    bucket: 'assets' | 'sites',
    key: string,
    contentType: string,
  ): Promise<string> {
    const id = `upload-${this.uploads.size + 1}-${Date.now()}`;
    this.uploads.set(id, { key: this.key(bucket, key), contentType, parts: new Map() });
    return id;
  }

  async uploadPart(
    bucket: 'assets' | 'sites',
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
  ): Promise<string> {
    const upload = this.uploads.get(uploadId);
    if (!upload || upload.key !== this.key(bucket, key)) throw new Error('NoSuchUpload');
    upload.parts.set(partNumber, Buffer.from(body));
    return `"etag-${partNumber}"`;
  }

  async completeMultipart(
    bucket: 'assets' | 'sites',
    key: string,
    uploadId: string,
    parts: { n: number; etag: string }[],
  ): Promise<void> {
    const upload = this.uploads.get(uploadId);
    if (!upload || upload.key !== this.key(bucket, key)) throw new Error('NoSuchUpload');
    const body = Buffer.concat(
      parts.toSorted((a, b) => a.n - b.n).map((part) => upload.parts.get(part.n)!),
    );
    this.objects.set(upload.key, { body, contentType: upload.contentType });
    this.uploads.delete(uploadId);
  }

  async abortMultipart(_bucket: 'assets' | 'sites', _key: string, uploadId: string): Promise<void> {
    this.uploads.delete(uploadId);
  }

  async uploadFile(
    bucket: 'assets' | 'sites',
    key: string,
    path: string,
    contentType: string,
  ): Promise<void> {
    await this.putObject(bucket, key, await readFile(path), contentType);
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
