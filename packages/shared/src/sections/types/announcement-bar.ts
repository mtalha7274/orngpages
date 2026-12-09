import { z } from 'zod';
import { defineSection } from '../define';
import { CtaSchema, shortText } from '../primitives';

export const AnnouncementBarContentSchema = z.object({
  text: shortText(120),
  link: CtaSchema.optional(),
});
export type AnnouncementBarContent = z.infer<typeof AnnouncementBarContentSchema>;

export const announcementBarSection = defineSection({
  type: 'announcement-bar',
  label: 'Announcement bar',
  aiDescription: 'A thin strip above the navigation for a short promotion or notice.',
  variants: {
    simple: { label: 'Simple', aiDescription: 'One line of text with an optional link.' },
  },
  defaultVariant: 'simple',
  schema: AnnouncementBarContentSchema,
  minPerPage: 0,
  maxPerPage: 1,
  position: 'first',
  defaultContent: (settings) => ({
    text: settings.phone
      ? `Now booking. Call ${settings.phone}`
      : `Welcome to ${settings.businessName}`,
  }),
});
