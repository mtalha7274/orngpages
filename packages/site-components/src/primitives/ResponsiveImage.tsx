import type { ImageRef, RenderAsset } from '@repo/shared';
import { useSiteRender } from '../context';
import { cx } from '../utils/cx';

export interface ResolvedImage {
  src: string;
  srcSet?: string;
  width?: number;
  height?: number;
  alt: string;
  attribution?: RenderAsset['attribution'];
}

export function resolveImage(
  image: ImageRef,
  assets: Readonly<Record<string, RenderAsset>>,
): ResolvedImage | null {
  if ('assetId' in image) {
    const asset = assets[image.assetId];
    if (!asset) {
      return null;
    }
    const variants = asset.variants.toSorted((a, b) => a.width - b.width);
    return {
      src: asset.url,
      srcSet:
        variants.length > 0
          ? variants.map((variant) => `${variant.url} ${variant.width}w`).join(', ')
          : undefined,
      width: asset.width,
      height: asset.height,
      alt: image.alt ?? asset.alt,
      attribution: asset.attribution,
    };
  }
  return { src: image.url, width: image.width, height: image.height, alt: image.alt };
}

interface ResponsiveImageProps {
  image: ImageRef;
  /** `sizes` attribute describing the rendered width, e.g. "(min-width: 64rem) 50vw, 100vw". */
  sizes?: string;
  /** Above-the-fold images (the hero) load eagerly with high priority. */
  priority?: boolean;
  className?: string;
}

export function ResponsiveImage({
  image,
  sizes = '100vw',
  priority = false,
  className,
}: ResponsiveImageProps) {
  const { assets, mode } = useSiteRender();
  const resolved = resolveImage(image, assets);

  if (!resolved) {
    return mode === 'preview' ? (
      <div className={cx('image-missing', className)}>
        <span className="sr-only">Image unavailable</span>
      </div>
    ) : null;
  }

  return (
    <img
      src={resolved.src}
      srcSet={resolved.srcSet}
      sizes={resolved.srcSet ? sizes : undefined}
      width={resolved.width}
      height={resolved.height}
      alt={resolved.alt}
      loading={priority ? 'eager' : 'lazy'}
      decoding={priority ? 'sync' : 'async'}
      fetchPriority={priority ? 'high' : undefined}
      className={className}
    />
  );
}

/** Credit line for stock photos. */
export function ImageAttribution({ attribution }: { attribution: RenderAsset['attribution'] }) {
  if (!attribution) {
    return null;
  }
  return (
    <small className="attribution">
      Photo by{' '}
      <a href={attribution.photographerUrl} rel="noopener nofollow">
        {attribution.photographer}
      </a>{' '}
      on{' '}
      <a href={attribution.sourceUrl} rel="noopener nofollow">
        Pexels
      </a>
    </small>
  );
}
