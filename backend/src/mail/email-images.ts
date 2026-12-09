import type { Readable } from 'node:stream';
import { Injectable, Logger } from '@nestjs/common';
import sharp from 'sharp';
import { AppConfigService } from '../config/app-config.service';
import { submittableHost } from '../seo/indexnow';
import { StorageService } from '../storage/storage.service';

/** Formats every mail client shows (Outlook desktop has no WebP, Gmail has no SVG). */
const EMAIL_SAFE_EXTENSIONS = /\.(jpe?g|png|gif)$/i;

/**
 * Whether a mail client can load this image: an absolute `https` URL on a public host (Gmail and Outlook fetch images
 * through their own proxies, so `localhost`, a dev domain or an IP address never loads) in JPEG, PNG or GIF.
 */
export function emailSafeImageUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  return (
    parsed.protocol === 'https:' &&
    !parsed.port &&
    !parsed.username &&
    submittableHost(parsed.hostname.toLowerCase()) &&
    EMAIL_SAFE_EXTENSIONS.test(parsed.pathname)
  );
}

/** The JPEG copy of a stored image, next to it: `…/thumbnail-12.webp` becomes `…/thumbnail-12.jpg`. */
export function emailImageKey(key: string): string {
  return EMAIL_SAFE_EXTENSIONS.test(key) ? key : `${key.replace(/\.[a-z0-9]+$/i, '')}.jpg`;
}

async function readAll(stream: Readable): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
  }
  return Buffer.concat(chunks);
}

/**
 * Images in emails. A site's screenshot is stored as WebP for the dashboard; emails get a JPEG copy, made once next
 * to it in the public assets bucket and kept as long as the site (the URL never expires). Null when no mail client
 * could load it (a dev bucket on localhost, no screenshot, storage failing): the email then goes without the image
 * instead of showing a broken one.
 */
@Injectable()
export class EmailImageService {
  private readonly logger = new Logger(EmailImageService.name);

  constructor(
    private readonly storage: StorageService,
    private readonly config: AppConfigService,
  ) {}

  async siteScreenshot(thumbnailUrl: string | null | undefined): Promise<string | null> {
    if (!thumbnailUrl) {
      return null;
    }
    const base = `${this.config.get('storage').ASSETS_PUBLIC_BASE_URL.replace(/\/+$/, '')}/`;
    if (!thumbnailUrl.startsWith(base)) {
      return emailSafeImageUrl(thumbnailUrl) ? thumbnailUrl : null;
    }
    const key = thumbnailUrl.slice(base.length);
    const jpegKey = emailImageKey(key);
    const url = this.storage.publicUrl(jpegKey);
    if (!emailSafeImageUrl(url)) {
      return null;
    }
    if (jpegKey === key) {
      return url;
    }
    try {
      await this.storage.headObject('assets', jpegKey);
      return url;
    } catch {
      // Not made yet: made below.
    }
    try {
      const source = await readAll(await this.storage.getObjectStream('assets', key));
      const jpeg = await sharp(source)
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer();
      await this.storage.putObject('assets', jpegKey, jpeg, 'image/jpeg');
      return url;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`email.image_failed key=${key} reason=${reason}`);
      return null;
    }
  }
}
