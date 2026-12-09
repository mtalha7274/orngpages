import { z } from 'zod';
import { ChangeSetSchema } from '../agent/primitives';
import { SectionTypeSchema } from '../sections';
import { SeoSchema, SiteSettingsSchema } from '../site-settings';
import { FontIdSchema, ThemeColorsSchema, ThemeSchema } from '../theme';

/** Deep-partial version of `ThemeSchema`: a tool changing just the primary color shouldn't have to resupply
 * the other 8, and likewise for a single font. Exported for `update_theme`'s tool input (B9.3.3). */
// CN5.2: `googleFonts` is set by a clone or an import (checked with Google), never by a patch.
export const ThemePatchSchema = ThemeSchema.omit({ googleFonts: true })
  .partial()
  .extend({
    colors: ThemeColorsSchema.partial().optional(),
    fonts: z
      .object({ heading: FontIdSchema.optional(), body: FontIdSchema.optional() })
      .partial()
      .optional(),
  });

/** One page-edit operation (B5.4.1). Every mutating the AI tool, template apply, and Undo produce these. */
export const PageOperationSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('section.update'),
    sectionId: z.string().min(1),
    changes: z.array(z.object({ path: z.string().min(1), value: z.unknown() })).min(1),
  }),
  z.object({
    op: z.literal('section.add'),
    type: SectionTypeSchema,
    variant: z.string().min(1),
    position: z.union([
      z.object({ after: z.string().min(1) }),
      z.literal('start'),
      z.literal('end'),
    ]),
    content: z.unknown(),
  }),
  z.object({ op: z.literal('section.remove'), sectionId: z.string().min(1) }),
  z.object({ op: z.literal('section.reorder'), sectionIds: z.array(z.string().min(1)).min(1) }),
  z.object({
    op: z.literal('section.setVariant'),
    sectionId: z.string().min(1),
    variant: z.string().min(1),
  }),
  z.object({
    op: z.literal('section.setVisibility'),
    sectionId: z.string().min(1),
    visible: z.boolean(),
  }),
  z.object({ op: z.literal('theme.update'), theme: ThemePatchSchema }),
  z.object({ op: z.literal('settings.update'), settings: SiteSettingsSchema.partial() }),
  z.object({ op: z.literal('seo.update'), seo: SeoSchema.partial() }),
  z.object({
    op: z.literal('page.replace'),
    theme: ThemeSchema,
    siteSettings: SiteSettingsSchema,
    seo: SeoSchema,
    sections: z.array(
      z.object({
        type: SectionTypeSchema,
        variant: z.string().min(1),
        content: z.unknown(),
        isVisible: z.boolean().default(true),
      }),
    ),
  }),
]);
export type PageOperation = z.infer<typeof PageOperationSchema>;

/** One field-level, invertible record inside a `ChangeSet` (append-only, B5.5.1). */
export interface ChangeOperation {
  op: PageOperation['op'];
  /** sectionId | 'theme' | 'settings' | 'seo' | 'page' */
  target: string;
  path?: string;
  before: unknown;
  after: unknown;
}

/** `GET /projects/:projectId/change-sets` (B5.5.3): cursor = opaque base64 of `createdAt,id`. */
export const ChangeSetListSchema = z.object({
  items: z.array(ChangeSetSchema),
  nextCursor: z.string().nullable(),
});
export type ChangeSetList = z.infer<typeof ChangeSetListSchema>;
