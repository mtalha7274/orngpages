import { z } from 'zod';
import { defineSection } from '../define';
import { shortText } from '../primitives';

export const TestimonialSchema = z.object({
  quote: shortText(400),
  author: shortText(60),
  detail: shortText(60).optional(),
  rating: z.number().int().min(1).max(5).optional(),
  /** Sample reviews must never be published as if real (B8.1.7). */
  isPlaceholder: z.boolean().default(false),
});

export const TestimonialsContentSchema = z.object({
  heading: shortText(80),
  items: z.array(TestimonialSchema).min(1).max(9),
});
export type TestimonialsContent = z.infer<typeof TestimonialsContentSchema>;

export const testimonialsSection = defineSection({
  type: 'testimonials',
  label: 'Testimonials',
  aiDescription:
    'Real customer reviews. Never invent reviews; use clearly marked placeholders instead.',
  variants: {
    cards: { label: 'Cards', aiDescription: 'Several reviews side by side.' },
    'single-quote': { label: 'Single quote', aiDescription: 'One standout review, shown large.' },
    'pull-quote': {
      label: 'Pull-quote band',
      aiDescription:
        'A brand-coloured band with the first review as a huge pull quote and the others in a small row beneath.',
    },
  },
  defaultVariant: 'cards',
  schema: TestimonialsContentSchema,
  minPerPage: 0,
  maxPerPage: null,
  position: 'any',
  defaultContent: () => ({
    heading: 'What customers say',
    items: [
      {
        quote: 'Add a real review from a happy customer here.',
        author: 'Customer name',
        isPlaceholder: true,
      },
    ],
  }),
});
