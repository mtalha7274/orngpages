import { SITE_MANIFEST_PATH, SiteManifestSchema, type SiteTemplateMeta } from '@repo/shared';

/**
 * A template's files with the owner's business name in place of the sample one. Section files read the name with
 * `useSite()`, so only `site.json` changes: the site name, and the page titles and descriptions that mention it.
 * No AI call; the rest of the copy stays sample text the owner (or the AI, as a normal edit) changes later.
 */
export function personalizeTemplate(
  files: ReadonlyMap<string, string>,
  meta: Pick<SiteTemplateMeta, 'sampleBusinessName'>,
  businessName: string,
): Map<string, string> {
  const next = new Map(files);
  const manifest = SiteManifestSchema.parse(JSON.parse(next.get(SITE_MANIFEST_PATH) ?? '{}'));
  const swap = (text: string) => text.replaceAll(meta.sampleBusinessName, businessName);
  for (const page of manifest.pages) {
    page.title = swap(page.title).slice(0, 120);
    if (page.description !== undefined) {
      page.description = swap(page.description).slice(0, 300);
    }
  }
  manifest.name = businessName;
  next.set(SITE_MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  return next;
}
