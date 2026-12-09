import type { Readable } from 'node:stream';
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

export const S3_CLIENT = Symbol('S3_CLIENT');

/** Key helpers (B1.6.1). */
export const storageKeys = {
  asset: (projectId: string, assetId: string, variant: string) =>
    `assets/${projectId}/${assetId}/${variant}.webp`,
  /** Non-webp processed output (the JPEG fallback, logo PNGs/favicons — B6.2.2-3). */
  assetVariant: (projectId: string, assetId: string, variant: string, ext: 'jpg' | 'png') =>
    `assets/${projectId}/${assetId}/${variant}.${ext}`,
  assetOriginal: (projectId: string, assetId: string, ext: string) =>
    `assets/${projectId}/${assetId}/original.${ext}`,
  siteDeployment: (projectId: string, deploymentId: string) =>
    `sites/${projectId}/${deploymentId}/`,
};

/** `deletePrefix` only takes a key under a whole folder at least two levels deep: `assets/<id>/`, or anything below it
 * (`assets/<id>/<assetId>/original.jpg`). Never a bucket's top folder, and never a partial id (`assets/ab`, which
 * would also match `assets/abc/`). */
export function assertScopedPrefix(prefix: string): void {
  if (!/^[^/]+\/[^/]+\//.test(prefix)) {
    throw new Error(`storage.unsafe_prefix prefix=${JSON.stringify(prefix)}`);
  }
}

@Injectable()
export class StorageService {
  constructor(
    @Inject(S3_CLIENT) private readonly client: S3Client,
    private readonly config: AppConfigService,
  ) {}

  private bucket(kind: 'assets' | 'sites'): string {
    const { S3_BUCKET_ASSETS, S3_BUCKET_SITES } = this.config.get('storage');
    return kind === 'assets' ? S3_BUCKET_ASSETS : S3_BUCKET_SITES;
  }

  async putObject(
    bucket: 'assets' | 'sites',
    key: string,
    body: Buffer | Uint8Array | string,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket(bucket),
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async deleteObject(bucket: 'assets' | 'sites', key: string): Promise<void> {
    const result = await this.client.send(
      new DeleteObjectsCommand({
        Bucket: this.bucket(bucket),
        Delete: { Objects: [{ Key: key }] },
      }),
    );
    if (result.Errors?.length) throw new Error('File deletion failed');
  }

  async getObjectStream(bucket: 'assets' | 'sites', key: string): Promise<Readable> {
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket(bucket), Key: key }),
    );
    return result.Body as Readable;
  }

  async headObject(bucket: 'assets' | 'sites', key: string) {
    return this.client.send(new HeadObjectCommand({ Bucket: this.bucket(bucket), Key: key }));
  }

  /** Presigned PUT for simple server-to-server uploads (e.g. publishing rendered HTML). */
  async presignPut(
    bucket: 'assets' | 'sites',
    key: string,
    options?: { expiresInSeconds?: number },
  ): Promise<string> {
    return getSignedUrl(
      this.client,
      new PutObjectCommand({ Bucket: this.bucket(bucket), Key: key }),
      {
        expiresIn: options?.expiresInSeconds ?? 300,
      },
    );
  }

  /**
   * Deletes every object under `prefix`. Refuses anything shallower than a site's folder (`assertScopedPrefix`), so
   * a bad id can never empty a whole bucket. Throws when R2
   * reports a key it couldn't delete (`DeleteObjects` answers 200 with per-key `Errors`), so callers retry.
   */
  async deletePrefix(bucket: 'assets' | 'sites', prefix: string): Promise<void> {
    assertScopedPrefix(prefix);
    // Each page's continuation token depends on the previous page, so this can't be parallelized.
    let continuationToken: string | undefined;
    do {
      // eslint-disable-next-line no-await-in-loop
      const listed = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket(bucket),
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      const objects = (listed.Contents ?? []).flatMap((object) =>
        object.Key ? [{ Key: object.Key }] : [],
      );
      if (objects.length > 0) {
        // eslint-disable-next-line no-await-in-loop
        const deleted = await this.client.send(
          new DeleteObjectsCommand({ Bucket: this.bucket(bucket), Delete: { Objects: objects } }),
        );
        const failed = deleted.Errors ?? [];
        if (failed.length > 0) {
          throw new Error(
            `storage.delete_failed bucket=${bucket} prefix=${prefix} failed=${failed.length} first=${failed[0]?.Key ?? '?'} code=${failed[0]?.Code ?? '?'}`,
          );
        }
      }
      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);
  }

  /** The folder names directly under `prefix` (`assets/` → each site's id). Ops use only (DATA-DELETION X2.1). */
  async listFolders(bucket: 'assets' | 'sites', prefix: string): Promise<string[]> {
    const folders: string[] = [];
    let continuationToken: string | undefined;
    do {
      // eslint-disable-next-line no-await-in-loop
      const listed = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket(bucket),
          Prefix: prefix,
          Delimiter: '/',
          ContinuationToken: continuationToken,
        }),
      );
      for (const common of listed.CommonPrefixes ?? []) {
        const name = common.Prefix?.slice(prefix.length).replace(/\/$/, '');
        if (name) {
          folders.push(name);
        }
      }
      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);
    return folders;
  }

  /** How many objects, and bytes, sit under `prefix`. Ops use only (DATA-DELETION X2.1). */
  async prefixUsage(
    bucket: 'assets' | 'sites',
    prefix: string,
  ): Promise<{ objects: number; bytes: number }> {
    let objects = 0;
    let bytes = 0;
    let continuationToken: string | undefined;
    do {
      // eslint-disable-next-line no-await-in-loop
      const listed = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket(bucket),
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      for (const object of listed.Contents ?? []) {
        objects += 1;
        bytes += object.Size ?? 0;
      }
      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);
    return { objects, bytes };
  }

  publicUrl(key: string): string {
    return `${this.config.get('storage').ASSETS_PUBLIC_BASE_URL}/${key}`;
  }
}
