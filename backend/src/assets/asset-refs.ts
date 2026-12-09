/**
 * Recursively finds every asset id referenced by an arbitrary JSON value — theme, site settings, seo or a
 * section's content — by looking for the shared `AssetImageRefSchema` shape (`{ assetId, alt? }`) wherever it
 * appears. Used both to resolve `{assetId}` refs into render-ready URLs (B5.7/B6) and to guard asset deletion
 * (B6.3.2): the same walk works for either because both just need "which asset ids does this JSON mention."
 */
export function collectAssetRefs(value: unknown, into: Set<string> = new Set()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) {
      collectAssetRefs(item, into);
    }
    return into;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.assetId === 'string') {
      into.add(record.assetId);
    }
    for (const [key, nested] of Object.entries(record)) {
      if (key !== 'assetId') {
        collectAssetRefs(nested, into);
      }
    }
  }
  return into;
}
