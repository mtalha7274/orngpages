import { Injectable } from '@nestjs/common';
import sharp from 'sharp';
import type { AssetVariant } from '../database/entities';
import { storageKeys, StorageService } from '../storage/storage.service';

/** WebP widths generated for every non-logo upload (B6.2.2). Never upscaled past the source's own width. */
const PHOTO_WIDTHS = [480, 960, 1600, 2400];
const JPEG_FALLBACK_WIDTH = 1600;
const FAVICON_SIZES = [32, 180, 512];
const LOGO_PNG_SIZE = 512;

export interface ProcessedPhoto {
  width: number;
  height: number;
  variants: AssetVariant[];
}

export interface ProcessedLogo extends ProcessedPhoto {
  palette: string[];
}

@Injectable()
export class ImageProcessingService {
  constructor(private readonly storage: StorageService) {}

  /** B6.2.1-2-4: auto-orient, strip EXIF/GPS, emit WebP variants + one JPEG fallback, store dimensions. */
  async processPhoto(
    projectId: string,
    assetId: string,
    original: Buffer,
  ): Promise<ProcessedPhoto> {
    const source = sharp(original, { failOn: 'none' }).rotate();
    // `.metadata()` on a pipeline reports the *input's* dimensions, not the pending `.rotate()`'s output —
    // for a sideways phone photo (EXIF orientation 5-8) that's the un-swapped width/height. Only an actual
    // decode reflects what auto-orient really produced, so run one (raw — cheapest, and format-agnostic) to
    // get the real numbers.
    const { info } = await source.clone().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    if (!width || !height) {
      throw new Error('Could not read image dimensions');
    }

    const variants: AssetVariant[] = [];
    for (const targetWidth of PHOTO_WIDTHS.filter((candidate) => candidate <= width)) {
      // eslint-disable-next-line no-await-in-loop -- sharp pipelines share no state; sequential keeps memory bounded
      const buffer = await source
        .clone()
        .resize({ width: targetWidth, withoutEnlargement: true })
        .webp({ quality: 82 })
        .toBuffer();
      const key = storageKeys.asset(projectId, assetId, `${targetWidth}`);
      // eslint-disable-next-line no-await-in-loop
      await this.storage.putObject('assets', key, buffer, 'image/webp');
      variants.push({ width: targetWidth, format: 'webp', url: this.storage.publicUrl(key) });
    }
    // Always keep at least one variant even for images narrower than the smallest preset.
    if (variants.length === 0) {
      const buffer = await source.clone().webp({ quality: 82 }).toBuffer();
      const key = storageKeys.asset(projectId, assetId, `${width}`);
      await this.storage.putObject('assets', key, buffer, 'image/webp');
      variants.push({ width, format: 'webp', url: this.storage.publicUrl(key) });
    }

    const jpegWidth = Math.min(JPEG_FALLBACK_WIDTH, width);
    const jpegBuffer = await source
      .clone()
      .resize({ width: jpegWidth, withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
    const jpegKey = storageKeys.assetVariant(projectId, assetId, `${jpegWidth}-fallback`, 'jpg');
    await this.storage.putObject('assets', jpegKey, jpegBuffer, 'image/jpeg');
    variants.push({ width: jpegWidth, format: 'jpeg', url: this.storage.publicUrl(jpegKey) });

    return { width, height, variants };
  }

  /** B6.2.3: trim transparent padding, a 512px PNG, favicon sizes, and a ≤5-color dominant palette. */
  async processLogo(projectId: string, assetId: string, original: Buffer): Promise<ProcessedLogo> {
    const trimmed = sharp(original, { failOn: 'none' }).rotate().trim();
    // `trim()`'s bounding box is only computed by actually scanning pixels during an encode — `.metadata()`
    // on the pending pipeline still reports the pre-trim size, so probe with a real (raw) pass first.
    const { info } = await trimmed.clone().raw().toBuffer({ resolveWithObject: true });
    const { width, height } = info;
    if (!width || !height) {
      throw new Error('Could not read image dimensions');
    }

    const variants: AssetVariant[] = [];
    const pngSize = Math.min(LOGO_PNG_SIZE, Math.max(width, height));
    const pngBuffer = await trimmed
      .clone()
      .resize({ width: pngSize, height: pngSize, fit: 'inside', withoutEnlargement: true })
      .png()
      .toBuffer();
    const pngKey = storageKeys.assetVariant(projectId, assetId, `${pngSize}`, 'png');
    await this.storage.putObject('assets', pngKey, pngBuffer, 'image/png');
    variants.push({ width: pngSize, format: 'png', url: this.storage.publicUrl(pngKey) });

    for (const faviconSize of FAVICON_SIZES) {
      // eslint-disable-next-line no-await-in-loop
      const faviconBuffer = await trimmed
        .clone()
        .resize({
          width: faviconSize,
          height: faviconSize,
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
        .png()
        .toBuffer();
      const faviconKey = storageKeys.assetVariant(
        projectId,
        assetId,
        `favicon-${faviconSize}`,
        'png',
      );
      // eslint-disable-next-line no-await-in-loop
      await this.storage.putObject('assets', faviconKey, faviconBuffer, 'image/png');
      variants.push({ width: faviconSize, format: 'png', url: this.storage.publicUrl(faviconKey) });
    }

    const palette = await this.dominantPalette(trimmed.clone());

    return { width: pngSize, height: pngSize, variants, palette };
  }

  /** Quantizes to a small palette then reads back the top ≤5 distinct colors, most-frequent first. */
  private async dominantPalette(image: sharp.Sharp): Promise<string[]> {
    const { data, info } = await image
      .resize(64, 64, { fit: 'inside' })
      .removeAlpha()
      .toColorspace('srgb')
      .raw()
      .toBuffer({ resolveWithObject: true });

    const counts = new Map<string, number>();
    for (let offset = 0; offset + 2 < data.length; offset += info.channels) {
      const r = data[offset]!;
      const g = data[offset + 1]!;
      const b = data[offset + 2]!;
      // Bucket into 16-step increments per channel so near-identical anti-aliased pixels count together.
      const key = `${r & 0xf0}-${g & 0xf0}-${b & 0xf0}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    return [...counts.entries()]
      .toSorted((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key]) => {
        const [r, g, b] = key.split('-').map(Number);
        return `#${[r, g, b].map((channel) => channel!.toString(16).padStart(2, '0')).join('')}`;
      });
  }
}
