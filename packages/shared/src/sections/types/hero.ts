import { z } from 'zod';
import { defineSection } from '../define';
import { CtaSchema, ImageRefSchema, shortText } from '../primitives';
import { primaryCtaFor } from './defaults';

export const HEADLINE_SIZES = ['default', 'large', 'extra-large'] as const;

export const HeroContentSchema = z.object({
  eyebrow: shortText(40).optional(),
  headline: shortText(80),
  subheadline: shortText(220).optional(),
  headlineSize: z.enum(HEADLINE_SIZES).default('default'),
  primaryCta: CtaSchema,
  secondaryCta: CtaSchema.optional(),
  image: ImageRefSchema.optional(),
});
export type HeroContent = z.infer<typeof HeroContentSchema>;

const HeroWithImageSchema = HeroContentSchema.extend({ image: ImageRefSchema });

export const heroSection = defineSection({
  type: 'hero',
  label: 'Hero',
  aiDescription:
    'The big banner at the top of the page: main headline, a supporting line and the main call to action.',
  variants: {
    centered: {
      label: 'Centered',
      aiDescription: 'Headline and buttons centered. No photo needed.',
    },
    'split-image': {
      label: 'Text and photo',
      aiDescription: 'Headline on one side, a photo on the other.',
    },
    'image-background': {
      label: 'Photo background',
      aiDescription: 'A full-width photo behind the headline with a dark overlay for readability.',
    },
    editorial: {
      label: 'Editorial',
      aiDescription:
        'Magazine-style: an oversized, left-aligned display headline with a tall photo offset to the side over a tinted block.',
    },
    statement: {
      label: 'Bold statement',
      aiDescription:
        'A dark, high-contrast band with a huge headline and the supporting line beside it; an optional wide photo strip below.',
    },
  },
  defaultVariant: 'centered',
  schema: HeroContentSchema,
  variantSchemas: {
    'split-image': HeroWithImageSchema,
    'image-background': HeroWithImageSchema,
    editorial: HeroWithImageSchema,
  },
  minPerPage: 0,
  maxPerPage: 1,
  position: 'any',
  defaultContent: (settings) => ({
    headline: settings.tagline ?? settings.businessName,
    ...(settings.serviceArea ? { subheadline: `Proudly serving ${settings.serviceArea}` } : {}),
    headlineSize: 'default' as const,
    primaryCta: primaryCtaFor(settings),
  }),
});
