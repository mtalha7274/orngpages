import { z } from 'zod';
import { MAX_FILE_BYTES, MAX_SITE_FILES } from '../code';

/**
 * Site templates: finished code sites an owner can start from instead of a first AI build. A template is a zip
 * uploaded in the admin dashboard (the site's files plus this `template.json`); it's stored in the database, never
 * in the app's code, and costs a fixed price in credits that the admin dashboard can change.
 */
export const TEMPLATE_META_FILE = 'template.json';

/** An uploaded template: at most this many files and bytes of text (a typical one is ~20 files, ~20 KB). */
export const TEMPLATE_MAX_FILES = MAX_SITE_FILES;
export const TEMPLATE_MAX_BYTES = 2_000_000;

/** What a template costs until the admin dashboard changes it. */
export const TEMPLATE_DEFAULT_PRICE_CREDITS = 5;

export const TemplateSlugSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and dashes')
  .max(60);

/** `template.json`. */
export const SiteTemplateMetaSchema = z.object({
  /** Its id in links (`pool-care`). Uploading a template with a slug that exists replaces that one's design. */
  slug: TemplateSlugSchema,
  /** The template's own name in the gallery ("Clearwater"), not the sample business. */
  name: z.string().min(1).max(60),
  /** The trade it's written for ("Pool cleaning"); the gallery filters by it. */
  category: z.string().min(1).max(60),
  description: z.string().min(1).max(240),
  /** The business name in `site.json`; replaced with the owner's when the template is used. Section files read
   * the name with `useSite()` instead of spelling it out. */
  sampleBusinessName: z.string().min(1).max(120),
  /** Gallery order, lowest first; a new template without one goes last. */
  sortOrder: z.number().int().optional(),
});
export type SiteTemplateMeta = z.infer<typeof SiteTemplateMetaSchema>;

export const SiteTemplatePageSchema = z.object({ path: z.string(), label: z.string() });

export const SiteTemplateSummarySchema = z.object({
  slug: TemplateSlugSchema,
  name: z.string(),
  category: z.string(),
  description: z.string(),
  thumbnailUrl: z.string().nullable(),
  priceCredits: z.number(),
  pages: z.array(SiteTemplatePageSchema),
});
export type SiteTemplateSummary = z.infer<typeof SiteTemplateSummarySchema>;

export const SiteTemplateListSchema = z.object({ items: z.array(SiteTemplateSummarySchema) });
export type SiteTemplateList = z.infer<typeof SiteTemplateListSchema>;

/** `GET /templates/:slug/preview`: every page as a standalone static HTML document (no scripts). */
export const SiteTemplatePreviewSchema = z.object({
  pages: z.array(SiteTemplatePageSchema.extend({ html: z.string() })),
});
export type SiteTemplatePreview = z.infer<typeof SiteTemplatePreviewSchema>;

/** Characters that would break the JSX or JSON the name is written into. */
const BUSINESS_NAME_RE = /^[^<>{}\\`]+$/;

export const UseTemplateRequestSchema = z.object({
  templateSlug: TemplateSlugSchema,
  businessName: z
    .string()
    .trim()
    .min(1, 'Add your business name')
    .max(80)
    .regex(BUSINESS_NAME_RE, "The name can't contain < > { } \\ or `"),
});
export type UseTemplateRequest = z.infer<typeof UseTemplateRequestSchema>;

/** Admin dashboard: a template with what only operators see. */
export const AdminSiteTemplateSchema = SiteTemplateSummarySchema.extend({
  id: z.string(),
  published: z.boolean(),
  sortOrder: z.number().int(),
  useCount: z.number().int(),
  updatedAt: z.string(),
});
export type AdminSiteTemplate = z.infer<typeof AdminSiteTemplateSchema>;

/**
 * Junk a zip tool adds (`__MACOSX/`, `.DS_Store`) is dropped, and a single folder everything sits in
 * (`pool-care/site.json`) is unwrapped, so a zipped folder and a zip of its contents both work.
 */
export function normalizeTemplatePackage(files: Record<string, string>): Record<string, string> {
  const kept = Object.entries(files).filter(
    ([path]) =>
      !path.endsWith('/') &&
      !path.split('/').some((part) => part === '__MACOSX' || part === '.DS_Store'),
  );
  const tops = new Set(kept.map(([path]) => path.split('/')[0]));
  const [top] = tops;
  const wrapped =
    tops.size === 1 && top !== undefined && kept.every(([path]) => path.startsWith(`${top}/`));
  return Object.fromEntries(
    kept.map(([path, content]) => [wrapped ? path.slice(top.length + 1) : path, content]),
  );
}

/** `POST /admin/templates`: an unzipped template package (the admin dashboard unzips it in the browser). */
export const AdminUploadTemplateRequestSchema = z.object({
  files: z
    .record(z.string().max(300), z.string().max(MAX_FILE_BYTES))
    .refine((files) => Object.keys(files).length <= TEMPLATE_MAX_FILES + 20, 'Too many files'),
  /** A template with this slug exists: replace its design (its price, visibility and use count stay). */
  replace: z.boolean().default(false),
  /** A new template is shown to owners at once, or hidden until published here. */
  published: z.boolean().default(true),
});
export type AdminUploadTemplateRequest = z.input<typeof AdminUploadTemplateRequestSchema>;

/** `GET /admin/templates/:id/files`: the package as uploaded, to download as a zip. */
export const AdminTemplatePackageSchema = z.object({
  slug: TemplateSlugSchema,
  files: z.record(z.string(), z.string()),
});
export type AdminTemplatePackage = z.infer<typeof AdminTemplatePackageSchema>;

export const AdminDeleteTemplateRequestSchema = z.object({
  reason: z.string().trim().max(500).default(''),
});

export const AdminUpdateTemplateRequestSchema = z.object({
  priceCredits: z.number().min(0).max(1000).multipleOf(0.01).optional(),
  published: z.boolean().optional(),
  reason: z.string().trim().max(500).default(''),
});
export type AdminUpdateTemplateRequest = z.infer<typeof AdminUpdateTemplateRequestSchema>;
