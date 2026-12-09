import { rgbToHex } from '@repo/shared';

interface Bucket {
  red: number;
  green: number;
  blue: number;
  count: number;
}

const MIN_DISTANCE = 60;

/**
 * Dominant colors from RGBA pixels: 16 levels per channel, ignoring transparent and near-white background pixels,
 * most common first, skipping colors too close to one already picked.
 */
export function extractPalette(pixels: ArrayLike<number>, count = 3): string[] {
  const buckets = new Map<number, Bucket>();
  for (let index = 0; index + 3 < pixels.length; index += 4) {
    const red = pixels[index] ?? 0;
    const green = pixels[index + 1] ?? 0;
    const blue = pixels[index + 2] ?? 0;
    const alpha = pixels[index + 3] ?? 0;
    if (alpha < 128 || (red > 235 && green > 235 && blue > 235)) {
      continue;
    }
    const key = Math.floor(red / 16) * 256 + Math.floor(green / 16) * 16 + Math.floor(blue / 16);
    const bucket = buckets.get(key) ?? { red: 0, green: 0, blue: 0, count: 0 };
    bucket.red += red;
    bucket.green += green;
    bucket.blue += blue;
    bucket.count += 1;
    buckets.set(key, bucket);
  }

  const picked: Array<[number, number, number]> = [];
  for (const bucket of [...buckets.values()].toSorted((a, b) => b.count - a.count)) {
    const color: [number, number, number] = [
      bucket.red / bucket.count,
      bucket.green / bucket.count,
      bucket.blue / bucket.count,
    ];
    const distinct = picked.every(
      ([red, green, blue]) =>
        Math.hypot(red - color[0], green - color[1], blue - color[2]) >= MIN_DISTANCE,
    );
    if (distinct) {
      picked.push(color);
    }
    if (picked.length === count) {
      break;
    }
  }
  return picked.map((color) => rgbToHex(color));
}

/** Reads an image file on the device (nothing is uploaded) and returns its dominant colors. */
export async function paletteFromImage(file: Blob, count = 3): Promise<string[]> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 64 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) {
    bitmap.close();
    return [];
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return extractPalette(context.getImageData(0, 0, canvas.width, canvas.height).data, count);
}
