import type { LlmContentPart } from '../../ai/types';
import type { AssetEntity } from '../../database/entities';

const PREFERRED_ATTACHMENT_WIDTH = 960;

function bestVariantUrl(asset: AssetEntity): string | null {
  if (asset.variants.length === 0) {
    return asset.url || null;
  }
  const notLarger = asset.variants.filter((variant) => variant.width <= PREFERRED_ATTACHMENT_WIDTH);
  const pick =
    notLarger.length > 0
      ? notLarger.toSorted((a, b) => b.width - a.width)[0]!
      : asset.variants.toSorted((a, b) => a.width - b.width)[0]!;
  return pick.url;
}

/**
 * AI-COST-PLAN Q4.3: the copy the model looks at. xAI reads JPEG and PNG only (not the WebP variants the site
 * uses), and tiles an image to at most ~1.8k tokens, so the compressed JPEG fallback (≤ 1600 px, q82, EXIF
 * stripped at upload) is the right one. WebP is the last resort for assets processed before it existed.
 */
function modelImageUrl(asset: AssetEntity): string | null {
  const readable = asset.variants.filter(
    (variant) => variant.format === 'jpeg' || variant.format === 'png',
  );
  if (readable.length > 0) {
    return readable.toSorted((a, b) => a.width - b.width)[0]!.url;
  }
  if (/^image\/(?:jpeg|png)$/.test(asset.mimeType) && asset.url) {
    return asset.url;
  }
  return bestVariantUrl(asset);
}

/** B6.6.3: what the AI needs to put the image on the site herself: its URL (an `<img src>` in the code), size and
 * colours. Sent alongside the image, or instead of it for a model that can't see images (B6.6.2). */
export function describeAttachment(asset: AssetEntity): string {
  const url = asset.url || (asset.variants.length > 0 ? bestVariantUrl(asset) : null);
  const details = [
    asset.width && asset.height ? `${asset.width}x${asset.height}` : null,
    asset.palette.length > 0 ? `colours ${asset.palette.slice(0, 5).join(', ')}` : null,
    asset.alt ? `"${asset.alt}"` : null,
  ].filter(Boolean);
  return `[attached image ${asset.id}${details.length > 0 ? ` (${details.join('; ')})` : ''}${url ? `, to use it on the site, set an <img src="${url}"> in the code` : ''}]`;
}

/** B6.6.2/B9.4.5: a chat attachment goes to the model as an image part when it's ready to view (and the model
 * can see images), otherwise a plain text description — so a still-processing or failed upload never silently
 * drops out of context. */
export function attachmentToContentPart(
  asset: AssetEntity | undefined,
  assetId: string,
  supportsVision = true,
): LlmContentPart {
  if (!asset) {
    return { type: 'text', text: `[attached image ${assetId} is no longer available]` };
  }
  if (asset.status !== 'READY') {
    return { type: 'text', text: `[attached image is still processing: ${asset.mimeType}]` };
  }
  if (!supportsVision) {
    return { type: 'text', text: describeAttachment(asset) };
  }
  const url = modelImageUrl(asset);
  if (!url) {
    return {
      type: 'text',
      text: `[attached image: ${asset.mimeType}, ${asset.width}x${asset.height}]`,
    };
  }
  return { type: 'image', url };
}
