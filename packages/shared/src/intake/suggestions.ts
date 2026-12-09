import type { BusinessType } from './enums';

export interface IntakeSuggestions {
  customers: readonly string[];
  services: readonly string[];
}

/** Chip suggestions per business type, shared by the intake UI (F4.1.7) and draft prompts (B8.3). */
export const INTAKE_SUGGESTIONS: Readonly<Record<BusinessType, IntakeSuggestions>> = {
  'pool-spa': {
    customers: ['Homeowners', 'HOAs', 'Property managers', 'Vacation rentals'],
    services: [
      'Weekly pool cleaning',
      'Equipment repair',
      'Openings & closings',
      'Green pool cleanup',
      'Hot tub service',
    ],
  },
  cleaning: {
    customers: ['Homeowners', 'Renters', 'Offices', 'Vacation rental hosts'],
    services: [
      'Standard cleaning',
      'Deep cleaning',
      'Move-in / move-out',
      'Office cleaning',
      'Carpet cleaning',
    ],
  },
  landscaping: {
    customers: ['Homeowners', 'HOAs', 'Commercial properties'],
    services: [
      'Lawn mowing',
      'Landscape design',
      'Tree & shrub care',
      'Irrigation',
      'Seasonal cleanup',
    ],
  },
  'contractor-handyman': {
    customers: ['Homeowners', 'Landlords', 'Real estate agents'],
    services: [
      'Home repairs',
      'Kitchen remodels',
      'Bathroom remodels',
      'Drywall & painting',
      'Decks & fences',
    ],
  },
  'plumbing-hvac-electrical': {
    customers: ['Homeowners', 'Businesses', 'Property managers'],
    services: [
      'Emergency repairs',
      'Installations',
      'Maintenance plans',
      'Inspections',
      'Water heaters',
    ],
  },
  'salon-barber': {
    customers: ['Women', 'Men', 'Kids', 'Weddings & events'],
    services: ['Haircuts', 'Color', 'Styling', 'Beard trims', 'Treatments'],
  },
  'beauty-spa': {
    customers: ['Women', 'Men', 'Couples', 'Weddings & events'],
    services: ['Facials', 'Massage', 'Nails', 'Lashes & brows', 'Waxing'],
  },
  'fitness-coaching': {
    customers: ['Beginners', 'Athletes', 'Seniors', 'Busy professionals'],
    services: [
      'Personal training',
      'Group classes',
      'Online coaching',
      'Nutrition plans',
      'Free consultation',
    ],
  },
  'restaurant-cafe': {
    customers: ['Locals', 'Families', 'Office workers', 'Visitors'],
    services: ['Dine-in', 'Takeout', 'Catering', 'Delivery', 'Private events'],
  },
  photography: {
    customers: ['Couples', 'Families', 'Businesses', 'Real estate agents'],
    services: ['Weddings', 'Portraits', 'Family sessions', 'Headshots', 'Events'],
  },
  'pet-services': {
    customers: ['Dog owners', 'Cat owners', 'Busy families'],
    services: ['Dog walking', 'Grooming', 'Pet sitting', 'Training', 'Boarding'],
  },
  'professional-services': {
    customers: ['Small businesses', 'Individuals', 'Startups'],
    services: ['Consultations', 'Bookkeeping', 'Tax preparation', 'Planning', 'Coaching'],
  },
  other: {
    customers: ['Local customers', 'Businesses', 'Families'],
    services: [],
  },
};

export function intakeSuggestionsFor(
  businessType: BusinessType | { other: string } | undefined,
): IntakeSuggestions {
  return typeof businessType === 'string'
    ? INTAKE_SUGGESTIONS[businessType]
    : INTAKE_SUGGESTIONS.other;
}
