import { z } from 'zod';
import { defineSection } from '../define';
import { ImageRefSchema, shortText } from '../primitives';

/** Curated icons the site renderer ships as inline SVG (F3.3.6). */
export const SERVICE_ICONS = [
  'sparkles',
  'droplets',
  'wrench',
  'hammer',
  'leaf',
  'scissors',
  'paintbrush',
  'home',
  'shield-check',
  'clock',
  'star',
  'heart',
  'dumbbell',
  'camera',
  'paw-print',
  'utensils',
  'truck',
  'phone',
  'calendar',
  'briefcase',
] as const;
export type ServiceIcon = (typeof SERVICE_ICONS)[number];

export const ServiceItemSchema = z.object({
  title: shortText(60),
  description: shortText(240).optional(),
  price: shortText(30).optional(),
  icon: z.enum(SERVICE_ICONS).optional(),
  image: ImageRefSchema.optional(),
});

export const ServicesContentSchema = z.object({
  heading: shortText(80),
  intro: shortText(240).optional(),
  items: z.array(ServiceItemSchema).min(1).max(12),
});
export type ServicesContent = z.infer<typeof ServicesContentSchema>;

export const servicesSection = defineSection({
  type: 'services',
  label: 'Services',
  aiDescription:
    'What the business offers, as a list of services with optional descriptions, prices and icons.',
  variants: {
    cards: {
      label: 'Cards',
      aiDescription: 'A grid of cards with icons or photos. Good for 3–9 services.',
    },
    list: {
      label: 'List',
      aiDescription: 'A simple two-column list. Good for many short services.',
    },
    'price-list': {
      label: 'Price list',
      aiDescription: 'Services with prices, like a menu. Every item needs a price.',
    },
    numbered: {
      label: 'Numbered index',
      aiDescription:
        'An editorial index: heading on the left, services as ruled rows with large numerals (01, 02…) and prices on the right.',
    },
    bento: {
      label: 'Bento grid',
      aiDescription:
        'An asymmetric grid where the first service is a large brand-coloured feature tile. Good for 3–7 services.',
    },
  },
  defaultVariant: 'cards',
  schema: ServicesContentSchema,
  variantSchemas: {
    'price-list': ServicesContentSchema.extend({
      items: z
        .array(ServiceItemSchema.extend({ price: shortText(30) }))
        .min(1)
        .max(12),
    }),
  },
  minPerPage: 0,
  maxPerPage: null,
  position: 'any',
  defaultContent: () => ({
    heading: 'What we offer',
    items: [{ title: 'Our main service', description: 'What customers get and why it matters.' }],
  }),
});
