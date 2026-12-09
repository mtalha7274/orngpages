import { z } from 'zod';
import { defineSection } from '../define';
import { CtaSchema, shortText } from '../primitives';

export const FooterContentSchema = z.object({
  tagline: shortText(120).optional(),
  showSocials: z.boolean().default(true),
  extraLinks: z.array(CtaSchema).max(6).default([]),
  legalText: shortText(200).optional(),
});
export type FooterContent = z.infer<typeof FooterContentSchema>;

export const footerSection = defineSection({
  type: 'footer',
  label: 'Footer',
  aiDescription:
    'The bottom of the page: business name, contact details, social links and copyright.',
  variants: {
    simple: { label: 'Simple', aiDescription: 'One compact row.' },
    columns: { label: 'Columns', aiDescription: 'Contact details, links and socials in columns.' },
  },
  defaultVariant: 'simple',
  schema: FooterContentSchema,
  minPerPage: 1,
  maxPerPage: 1,
  position: 'last',
  defaultContent: (settings) => ({
    ...(settings.tagline ? { tagline: settings.tagline } : {}),
    showSocials: true,
    extraLinks: [],
  }),
});
