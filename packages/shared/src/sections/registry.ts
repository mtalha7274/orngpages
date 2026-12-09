import { z } from 'zod';
import { contentSchemaFor, type SectionDefinition } from './define';
import { aboutSection } from './types/about';
import { announcementBarSection } from './types/announcement-bar';
import { contactFormSection } from './types/contact-form';
import { ctaBannerSection } from './types/cta-banner';
import { faqSection } from './types/faq';
import { footerSection } from './types/footer';
import { gallerySection } from './types/gallery';
import { heroSection } from './types/hero';
import { hoursLocationSection } from './types/hours-location';
import { navbarSection } from './types/navbar';
import { servicesSection } from './types/services';
import { testimonialsSection } from './types/testimonials';

/** Every section type the builder supports (BACKEND-PLAN §5.1). */
export const SECTION_REGISTRY = {
  'announcement-bar': announcementBarSection,
  navbar: navbarSection,
  hero: heroSection,
  about: aboutSection,
  services: servicesSection,
  gallery: gallerySection,
  testimonials: testimonialsSection,
  'cta-banner': ctaBannerSection,
  faq: faqSection,
  'hours-location': hoursLocationSection,
  'contact-form': contactFormSection,
  footer: footerSection,
} as const;

type Registry = typeof SECTION_REGISTRY;

export type SectionType = keyof Registry;
export const SECTION_TYPES = Object.keys(SECTION_REGISTRY) as [SectionType, ...SectionType[]];
export const SectionTypeSchema = z.enum(SECTION_TYPES);

export type SectionVariant<T extends SectionType> = keyof Registry[T]['variants'] & string;
export type SectionContentOf<T extends SectionType> = z.output<Registry[T]['schema']>;

/** A validated page section, discriminated on `type`. */
export type Section = {
  [T in SectionType]: {
    id: string;
    order: number;
    isVisible: boolean;
    type: T;
    variant: SectionVariant<T>;
    content: SectionContentOf<T>;
  };
}[SectionType];

export type SectionContent = Section['content'];

export function getSectionDefinition(type: SectionType): SectionDefinition {
  return SECTION_REGISTRY[type];
}

/** Bumped whenever a section content schema changes incompatibly (B5.6.1); pairs with a data migration
 * under `backend/scripts/content-migrations/`. Stored per-row on `PageSection.schemaVersion` and in every
 * `Deployment.snapshot`, so old rows/snapshots stay readable until migrated. */
export const SECTION_SCHEMA_VERSION = 2;

export const SectionSchema = z
  .object({
    id: z.string().min(1),
    order: z.number().int().nonnegative(),
    isVisible: z.boolean().default(true),
    type: SectionTypeSchema,
    variant: z.string(),
    content: z.unknown(),
  })
  .transform((section, ctx) => {
    const definition = getSectionDefinition(section.type);
    if (!Object.hasOwn(definition.variants, section.variant)) {
      ctx.addIssue({
        code: 'custom',
        path: ['variant'],
        message: `Unknown ${section.type} variant "${section.variant}"`,
      });
      return z.NEVER;
    }
    const result = contentSchemaFor(definition, section.variant).safeParse(section.content);
    if (!result.success) {
      for (const issue of result.error.issues) {
        ctx.addIssue({ code: 'custom', path: ['content', ...issue.path], message: issue.message });
      }
      return z.NEVER;
    }
    return { ...section, content: result.data } as Section;
  });
