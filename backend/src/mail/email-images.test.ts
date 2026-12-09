import { Readable } from 'node:stream';
import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { EmailImageService, emailImageKey, emailSafeImageUrl } from './email-images';

const PROD_BASE = 'https://assets.orngpages.com';
const DEV_BASE = 'http://localhost:9000/orngpages-assets';
const KEY = 'assets/p1/_site/thumbnail-12.webp';

async function webp(): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 40, channels: 3, background: '#e07a2f' } })
    .webp()
    .toBuffer();
}

function serviceWith(base: string, stored: Record<string, Buffer>) {
  const put = vi.fn<(bucket: string, key: string, body: Buffer, type: string) => Promise<void>>(
    (_bucket, key, body) => {
      stored[key] = body;
      return Promise.resolve();
    },
  );
  const storage = {
    publicUrl: (key: string) => `${base}/${key}`,
    headObject: (_bucket: string, key: string) =>
      stored[key] ? Promise.resolve({}) : Promise.reject(new Error('NotFound')),
    getObjectStream: (_bucket: string, key: string) =>
      stored[key]
        ? Promise.resolve(Readable.from([stored[key]]))
        : Promise.reject(new Error('NoSuchKey')),
    putObject: put,
  };
  const config = { get: () => ({ ASSETS_PUBLIC_BASE_URL: base }) };
  return { service: new EmailImageService(storage as never, config as never), put };
}

describe('emailSafeImageUrl', () => {
  it('takes a public https JPEG, PNG or GIF', () => {
    expect(emailSafeImageUrl(`${PROD_BASE}/assets/p1/_site/thumbnail-12.jpg`)).toBe(true);
    expect(emailSafeImageUrl(`${PROD_BASE}/a/b.png`)).toBe(true);
    expect(emailSafeImageUrl(`${PROD_BASE}/a/b.GIF`)).toBe(true);
  });

  it('refuses what a mail client cannot load', () => {
    for (const url of [
      `${DEV_BASE}/assets/p1/_site/thumbnail-12.jpg`,
      'https://localhost/a.jpg',
      'https://127.0.0.1/a.jpg',
      'https://minio.local/a.jpg',
      'https://assets.orngpages.com:9000/a.jpg',
      'http://assets.orngpages.com/a.jpg',
      `${PROD_BASE}/${KEY}`,
      `${PROD_BASE}/a/b.svg`,
      '/assets/p1/a.jpg',
      'not a url',
    ]) {
      expect({ url, safe: emailSafeImageUrl(url) }).toEqual({ url, safe: false });
    }
  });
});

describe('emailImageKey', () => {
  it('puts a JPEG next to a WebP and keeps a safe format as it is', () => {
    expect(emailImageKey(KEY)).toBe('assets/p1/_site/thumbnail-12.jpg');
    expect(emailImageKey('assets/p1/a/hero.png')).toBe('assets/p1/a/hero.png');
  });
});

describe('EmailImageService.siteScreenshot', () => {
  it('makes a JPEG copy of the WebP screenshot once and links it', async () => {
    const stored: Record<string, Buffer> = { [KEY]: await webp() };
    const { service, put } = serviceWith(PROD_BASE, stored);

    const url = await service.siteScreenshot(`${PROD_BASE}/${KEY}`);
    expect(url).toBe(`${PROD_BASE}/assets/p1/_site/thumbnail-12.jpg`);
    expect(put).toHaveBeenCalledWith(
      'assets',
      'assets/p1/_site/thumbnail-12.jpg',
      expect.any(Buffer),
      'image/jpeg',
    );
    expect((await sharp(stored['assets/p1/_site/thumbnail-12.jpg']).metadata()).format).toBe(
      'jpeg',
    );

    // The second email reuses it.
    expect(await service.siteScreenshot(`${PROD_BASE}/${KEY}`)).toBe(url);
    expect(put).toHaveBeenCalledTimes(1);
  });

  it('leaves the image out in dev, where the bucket is on localhost', async () => {
    const { service, put } = serviceWith(DEV_BASE, { [KEY]: await webp() });
    expect(await service.siteScreenshot(`${DEV_BASE}/${KEY}`)).toBeNull();
    expect(put).not.toHaveBeenCalled();
  });

  it('leaves the image out when there is no screenshot or it cannot be read', async () => {
    const { service } = serviceWith(PROD_BASE, {});
    expect(await service.siteScreenshot(null)).toBeNull();
    expect(await service.siteScreenshot(`${PROD_BASE}/${KEY}`)).toBeNull();
  });

  it('keeps a screenshot from another host only when mail clients can load it', async () => {
    const { service } = serviceWith(PROD_BASE, {});
    expect(await service.siteScreenshot('https://cdn.example.com/shot.png')).toBe(
      'https://cdn.example.com/shot.png',
    );
    expect(await service.siteScreenshot('https://cdn.example.com/shot.webp')).toBeNull();
    expect(await service.siteScreenshot(`${DEV_BASE}/${KEY}`)).toBeNull();
  });
});
