import type { ImageRef } from '@repo/shared';

/** Stable React key for an image reference. */
export function imageKey(image: ImageRef): string {
  return 'assetId' in image ? image.assetId : image.url;
}
