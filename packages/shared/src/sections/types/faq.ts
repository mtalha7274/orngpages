import { z } from 'zod';
import { defineSection } from '../define';
import { safeMarkdown, shortText } from '../primitives';

export const FaqContentSchema = z.object({
  heading: shortText(80),
  items: z
    .array(z.object({ question: shortText(140), answer: safeMarkdown(600) }))
    .min(1)
    .max(15),
});
export type FaqContent = z.infer<typeof FaqContentSchema>;

export const faqSection = defineSection({
  type: 'faq',
  label: 'FAQ',
  aiDescription: 'Common questions and answers (pricing, service area, scheduling, policies).',
  variants: {
    accordion: {
      label: 'Accordion',
      aiDescription: 'Questions that expand to show answers. Good for many questions.',
    },
    'two-column': {
      label: 'Two columns',
      aiDescription: 'All answers visible in two columns. Good for a few questions.',
    },
  },
  defaultVariant: 'accordion',
  schema: FaqContentSchema,
  minPerPage: 0,
  maxPerPage: 1,
  position: 'any',
  defaultContent: (settings) => ({
    heading: 'Questions & answers',
    items: [
      settings.serviceArea
        ? { question: 'Which areas do you serve?', answer: `We serve ${settings.serviceArea}.` }
        : {
            question: 'How do I get a quote?',
            answer: 'Send us a message and we will get back to you.',
          },
    ],
  }),
});
