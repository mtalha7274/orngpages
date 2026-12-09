import { z } from 'zod';

export const BUSINESS_TYPES = [
  'pool-spa',
  'cleaning',
  'landscaping',
  'contractor-handyman',
  'plumbing-hvac-electrical',
  'salon-barber',
  'beauty-spa',
  'fitness-coaching',
  'restaurant-cafe',
  'photography',
  'pet-services',
  'professional-services',
  'other',
] as const;
export const BusinessTypeSchema = z.enum(BUSINESS_TYPES);
export type BusinessType = z.infer<typeof BusinessTypeSchema>;

export const VIBES = ['friendly', 'premium', 'bold', 'minimal', 'playful', 'trustworthy'] as const;
export const VibeSchema = z.enum(VIBES);
export type Vibe = z.infer<typeof VibeSchema>;

export const GOALS = ['calls', 'quotes', 'bookings', 'visits'] as const;
export const GoalSchema = z.enum(GOALS);
export type Goal = z.infer<typeof GoalSchema>;
