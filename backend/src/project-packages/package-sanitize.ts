import sharp from 'sharp';

/**
 * SELF-HOSTED-TO-HOSTED OS6.23 (S2): images and files from a package go through the same rules as uploads. The type is
 * read from the bytes, never from the name; JPEG, PNG and WebP only for the owner's images (GIF too for visitors'
 * uploads, as the live app takes them); every image is decoded and encoded again, which drops its metadata and
 * anything hidden after or inside it (a polyglot). SVG and HTML never pass. PDFs must start like one; text must be
 * UTF-8 without NUL bytes.
 */

export type ImageFormat = 'webp' | 'jpeg' | 'png' | 'gif';

/** Big enough for any photo a site shows, small enough that a decompression bomb can't take the worker's memory. */
const MAX_PIXELS = 60_000_000;

export async function sanitizeImage(bytes: Buffer, expected: ImageFormat): Promise<Buffer | null> {
  try {
    const animated = expected === 'gif' || expected === 'webp';
    const image = sharp(bytes, { failOn: 'error', limitInputPixels: MAX_PIXELS, animated });
    const meta = await image.metadata();
    if (meta.format !== expected) return null;
    switch (expected) {
      case 'webp':
        return await image.webp({ quality: 82 }).toBuffer();
      case 'jpeg':
        return await image.jpeg({ quality: 85, mozjpeg: true }).toBuffer();
      case 'png':
        return await image.png({ compressionLevel: 9 }).toBuffer();
      case 'gif':
        return await image.gif().toBuffer();
    }
  } catch {
    return null;
  }
  return null;
}

export const VARIANT_FORMATS: Record<string, ImageFormat> = {
  webp: 'webp',
  jpg: 'jpeg',
  png: 'png',
};

export const IMAGE_MIME: Record<'webp' | 'jpeg' | 'png', string> = {
  webp: 'image/webp',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

/** A visitor's upload, checked by its declared type; null when it isn't what it says. */
export async function sanitizeVisitorFile(bytes: Buffer, type: string): Promise<Buffer | null> {
  switch (type) {
    case 'image/png':
      return sanitizeImage(bytes, 'png');
    case 'image/jpeg':
      return sanitizeImage(bytes, 'jpeg');
    case 'image/webp':
      return sanitizeImage(bytes, 'webp');
    case 'image/gif':
      return sanitizeImage(bytes, 'gif');
    case 'application/pdf':
      return bytes.subarray(0, 5).toString('latin1') === '%PDF-' ? bytes : null;
    case 'text/plain':
      try {
        new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        return bytes.includes(0) ? null : bytes;
      } catch {
        return null;
      }
    default:
      return null;
  }
}
