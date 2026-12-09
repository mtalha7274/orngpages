import { z } from 'zod';
import { defineSection } from '../define';
import { ImageRefSchema, safeMarkdown, shortText } from '../primitives';

export const HighlightSchema = z.object({
  label: shortText(40),
  value: shortText(20),
  /** Sample stats from templates must be replaced before they look like real claims (B8.1.7). */
  isPlaceholder: z.boolean().default(false),
});

export const AboutContentSchema = z.object({
  heading: shortText(80),
  body: safeMarkdown(1200),
  image: ImageRefSchema.optional(),
  highlights: z.array(HighlightSchema).max(4).default([]),
});
export type AboutContent = z.infer<typeof AboutContentSchema>;

export const aboutSection = defineSection({
  type: 'about',
  label: 'About',
  aiDescription:
    'Who the business is: its story, what makes it different, optionally with key numbers.',
  variants: {
    'text-image': {
      label: 'Text and photo',
      aiDescription: 'The story next to a photo of the owner, team or work.',
    },
    story: {
      label: 'Story',
      aiDescription: 'A centered story with optional highlight numbers. No photo needed.',
    },
    editorial: {
      label: 'Editorial with stats',
      aiDescription:
        'A large heading beside the story, an optional wide photo, and the highlights as a ruled strip of big numbers.',
    },
    overlap: {
      label: 'Photo with overlapping card',
      aiDescription:
        'A large photo with the story on a card that overlaps its edge. Needs a photo.',
    },
  },
  defaultVariant: 'story',
  schema: AboutContentSchema,
  variantSchemas: {
    'text-image': AboutContentSchema.extend({ image: ImageRefSchema }),
    overlap: AboutContentSchema.extend({ image: ImageRefSchema }),
  },
  minPerPage: 0,
  maxPerPage: null,
  position: 'any',
  defaultContent: (settings) => ({
    heading: 'About us',
    body: settings.serviceArea
      ? `${settings.businessName} serves ${settings.serviceArea}.`
      : `${settings.businessName} is a local business.`,
    highlights: [],
  }),
});
