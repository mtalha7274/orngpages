import { z } from 'zod';
import { defineSection } from '../define';
import { CtaSchema } from '../primitives';
import { telTarget } from './defaults';

export const NavbarContentSchema = z.object({
  /** When true, links are generated from the page's sections and `links` is ignored. */
  autoLinks: z.boolean().default(true),
  links: z.array(CtaSchema).max(6).default([]),
  cta: CtaSchema.optional(),
});
export type NavbarContent = z.infer<typeof NavbarContentSchema>;

export const navbarSection = defineSection({
  type: 'navbar',
  label: 'Navigation',
  aiDescription:
    'The top bar with the logo or business name, links to sections, and a call button.',
  variants: {
    'logo-left': {
      label: 'Logo on the left',
      aiDescription: 'Logo on the left, links and a button on the right.',
    },
    centered: {
      label: 'Centered',
      aiDescription: 'Logo centered with links below. Suits premium, minimal looks.',
    },
  },
  defaultVariant: 'logo-left',
  schema: NavbarContentSchema,
  minPerPage: 1,
  maxPerPage: 1,
  position: 'first',
  defaultContent: (settings) => ({
    autoLinks: true,
    links: [],
    ...(settings.phone ? { cta: { label: 'Call now', target: telTarget(settings.phone) } } : {}),
  }),
});
