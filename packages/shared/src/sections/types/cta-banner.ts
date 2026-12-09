import { z } from 'zod';
import { defineSection } from '../define';
import { CtaSchema, ImageRefSchema, shortText } from '../primitives';
import { primaryCtaFor } from './defaults';

export const CtaBannerContentSchema = z.object({
  headline: shortText(80),
  body: shortText(200).optional(),
  cta: CtaSchema,
  image: ImageRefSchema.optional(),
});
export type CtaBannerContent = z.infer<typeof CtaBannerContentSchema>;

const CtaBannerWithImageSchema = CtaBannerContentSchema.extend({ image: ImageRefSchema });

export const ctaBannerSection = defineSection({
  type: 'cta-banner',
  label: 'Call-to-action banner',
  aiDescription: 'A bold strip that asks visitors to take the next step (call, book, get a quote).',
  variants: {
    solid: { label: 'Solid color', aiDescription: 'Brand-colored background with a button.' },
    image: { label: 'Photo', aiDescription: 'A photo behind the message with an overlay.' },
    'split-photo': {
      label: 'Photo and colour split',
      aiDescription: 'Edge to edge: a photo on one half, the message on a brand-coloured half.',
    },
    'full-bleed': {
      label: 'Full-bleed photo',
      aiDescription:
        'A tall edge-to-edge photo with an oversized headline anchored bottom-left over a gradient.',
    },
  },
  defaultVariant: 'solid',
  schema: CtaBannerContentSchema,
  variantSchemas: {
    image: CtaBannerWithImageSchema,
    'split-photo': CtaBannerWithImageSchema,
    'full-bleed': CtaBannerWithImageSchema,
  },
  minPerPage: 0,
  maxPerPage: null,
  position: 'any',
  defaultContent: (settings) => ({
    headline: 'Ready to get started?',
    cta: primaryCtaFor(settings),
  }),
});
