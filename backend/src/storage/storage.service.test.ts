import { DeleteObjectsCommand, ListObjectsV2Command } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { assertScopedPrefix, StorageService } from './storage.service';

function storageWith(deleteErrors: { Key: string; Code: string }[] = []) {
  const send = vi.fn<(command: unknown) => Promise<unknown>>((command) => {
    if (command instanceof ListObjectsV2Command) {
      return Promise.resolve({
        Contents: [{ Key: 'assets/p1/a/original.jpg' }],
        IsTruncated: false,
      });
    }
    if (command instanceof DeleteObjectsCommand) {
      return Promise.resolve({ Errors: deleteErrors });
    }
    return Promise.resolve({});
  });
  const config = { get: () => ({ S3_BUCKET_ASSETS: 'assets-bucket', S3_BUCKET_SITES: 'sites' }) };
  return { storage: new StorageService({ send } as never, config as never), send };
}

describe('StorageService.deletePrefix (DATA-DELETION X1)', () => {
  it('only takes a site folder or a key inside one', () => {
    expect(() => assertScopedPrefix('assets/p1/')).not.toThrow();
    expect(() => assertScopedPrefix('assets/p1/a/original.jpg')).not.toThrow();
    for (const unsafe of ['', 'assets/', 'assets', 'assets//', 'assets/p1', '/p1/']) {
      expect(() => assertScopedPrefix(unsafe)).toThrow('unsafe_prefix');
    }
  });

  it('refuses an unsafe prefix before calling storage', async () => {
    const { storage, send } = storageWith();
    await expect(storage.deletePrefix('assets', 'assets/')).rejects.toThrow('unsafe_prefix');
    expect(send).not.toHaveBeenCalled();
  });

  it('throws when R2 reports keys it could not delete, so the caller retries', async () => {
    const { storage } = storageWith([{ Key: 'assets/p1/a/original.jpg', Code: 'InternalError' }]);
    await expect(storage.deletePrefix('assets', 'assets/p1/')).rejects.toThrow('delete_failed');
  });

  it('succeeds when every key was deleted', async () => {
    const { storage, send } = storageWith();
    await storage.deletePrefix('assets', 'assets/p1/');
    expect(send).toHaveBeenCalledTimes(2);
  });
});
