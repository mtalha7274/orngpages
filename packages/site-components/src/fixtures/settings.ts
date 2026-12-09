import { type SiteSettings, SiteSettingsSchema } from '@repo/shared';

export const FIXTURE_SETTINGS: SiteSettings = SiteSettingsSchema.parse({
  businessName: 'Crystal Clear Pools',
  tagline: 'Sparkling pools, zero hassle',
  phone: '(512) 555-0100',
  email: 'hello@crystalclear.example',
  address: {
    line1: '1400 Lake Austin Blvd',
    city: 'Austin',
    region: 'TX',
    postalCode: '78703',
    country: 'US',
  },
  serviceArea: 'Austin, Round Rock and Cedar Park',
  hours: [
    ...(['mon', 'tue', 'wed', 'thu', 'fri'] as const).map((day) => ({
      day,
      open: '08:00',
      close: '18:00',
      closed: false,
    })),
    { day: 'sat', open: '09:00', close: '14:30', closed: false },
    { day: 'sun', closed: true },
  ],
  socials: {
    instagram: 'https://instagram.com/crystalclearpools',
    facebook: 'https://facebook.com/crystalclearpools',
    linkedin: 'https://www.linkedin.com/company/crystal-clear-pools',
  },
});

export const MINIMAL_SETTINGS: SiteSettings = { businessName: 'Crystal Clear Pools', socials: {} };
