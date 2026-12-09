import { z } from 'zod';
import { RenderAssetSchema, SectionSchema } from '../sections';
import { SeoSchema, SiteSettingsSchema } from '../site-settings';
import { ThemeSchema } from '../theme';

/** Everything needed to render a site: used by previews, suggestions and the page endpoint. */
export const SitePreviewSchema = z.object({
  theme: ThemeSchema,
  siteSettings: SiteSettingsSchema,
  seo: SeoSchema,
  sections: z.array(SectionSchema),
  assets: z.record(z.string(), RenderAssetSchema),
});
export type SitePreview = z.infer<typeof SitePreviewSchema>;

/** `GET /projects/:projectId/page` (B5.7.1). */
export const PageSchema = SitePreviewSchema.extend({
  contentVersion: z.number().int().nonnegative(),
  liveContentVersion: z.number().int().nonnegative().nullable(),
  liveUrl: z.url().nullable(),
});
export type Page = z.infer<typeof PageSchema>;
