import type { BusinessType, Goal, Vibe } from './enums';

export const BUSINESS_TYPE_LABELS: Readonly<Record<BusinessType, string>> = {
  'pool-spa': 'Pool & Spa',
  cleaning: 'Cleaning',
  landscaping: 'Landscaping & Lawn',
  'contractor-handyman': 'Contractor / Handyman',
  'plumbing-hvac-electrical': 'Plumbing / HVAC / Electrical',
  'salon-barber': 'Salon / Barber',
  'beauty-spa': 'Beauty & Spa',
  'fitness-coaching': 'Fitness & Coaching',
  'restaurant-cafe': 'Restaurant / Café',
  photography: 'Photography',
  'pet-services': 'Pet Services',
  'professional-services': 'Professional Services',
  other: 'Other',
};

export const VIBE_LABELS: Readonly<Record<Vibe, { label: string; description: string }>> = {
  friendly: { label: 'Friendly', description: 'Warm and welcoming' },
  premium: { label: 'Premium', description: 'Polished and upscale' },
  bold: { label: 'Bold', description: 'Confident and eye-catching' },
  minimal: { label: 'Minimal', description: 'Clean and simple' },
  playful: { label: 'Playful', description: 'Fun and full of energy' },
  trustworthy: { label: 'Trustworthy', description: 'Reliable and professional' },
};

export const GOAL_LABELS: Readonly<Record<Goal, string>> = {
  calls: 'Call me',
  quotes: 'Request a quote',
  bookings: 'Book an appointment',
  visits: 'Visit my location',
};
