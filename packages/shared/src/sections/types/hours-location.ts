import { z } from 'zod';
import { defineSection } from '../define';
import { shortText } from '../primitives';

export const HoursLocationContentSchema = z.object({
  heading: shortText(80),
  showMap: z.boolean().default(true),
  showHours: z.boolean().default(true),
  serviceAreaText: shortText(160).optional(),
});
export type HoursLocationContent = z.infer<typeof HoursLocationContentSchema>;

export const hoursLocationSection = defineSection({
  type: 'hours-location',
  label: 'Hours & location',
  aiDescription:
    'Opening hours and address (or service area) from the business details, with directions.',
  variants: {
    'map-card': {
      label: 'Map card',
      aiDescription: 'Address and hours next to a map visitors can tap to load.',
    },
    simple: {
      label: 'Simple',
      aiDescription: 'Hours and address as text. Good for businesses that travel to customers.',
    },
  },
  defaultVariant: 'simple',
  schema: HoursLocationContentSchema,
  minPerPage: 0,
  maxPerPage: 1,
  position: 'any',
  defaultContent: (settings) => ({
    heading: settings.address ? 'Hours & location' : 'When and where we work',
    showMap: Boolean(settings.address),
    showHours: true,
    ...(settings.serviceArea ? { serviceAreaText: settings.serviceArea } : {}),
  }),
});
