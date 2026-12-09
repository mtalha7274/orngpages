import { describe, expect, it } from 'vitest';
import { IntakeAnswersSchema, IntakeDraftSchema } from '../site-settings';
import { BUSINESS_TYPES } from './enums';
import { BUSINESS_TYPE_LABELS } from './labels';
import { INTAKE_SUGGESTIONS, intakeSuggestionsFor } from './suggestions';

describe('intake suggestions', () => {
  it.each(BUSINESS_TYPES)('%s has a label and customer suggestions', (type) => {
    expect(BUSINESS_TYPE_LABELS[type]).toBeTruthy();
    expect(INTAKE_SUGGESTIONS[type].customers.length).toBeGreaterThan(0);
  });

  it('falls back to generic suggestions for custom business types', () => {
    expect(intakeSuggestionsFor({ other: 'Bike repair' })).toBe(INTAKE_SUGGESTIONS.other);
    expect(intakeSuggestionsFor('pool-spa').services).toContain('Weekly pool cleaning');
  });
});

describe('IntakeDraftSchema', () => {
  it('accepts partial answers saved while typing', () => {
    expect(
      IntakeDraftSchema.safeParse({
        businessName: '',
        contact: { phone: '(512' },
        vibe: [],
        businessType: { other: '' },
      }).success,
    ).toBe(true);
  });

  it('still rejects HTML and oversized values', () => {
    expect(IntakeDraftSchema.safeParse({ businessName: '<b>Pools</b>' }).success).toBe(false);
    expect(IntakeDraftSchema.safeParse({ vibe: ['bold', 'minimal', 'playful'] }).success).toBe(
      false,
    );
  });

  it('is stricter when intake is completed', () => {
    const complete = {
      businessName: 'Crystal Clear Pools',
      businessType: 'pool-spa',
      targetCustomers: ['Homeowners'],
      vibe: ['trustworthy'],
      brandColors: 'none',
      services: ['Weekly pool cleaning'],
      contact: { phone: '(512) 555-0100' },
      goals: ['calls'],
    };
    expect(IntakeAnswersSchema.safeParse(complete).success).toBe(true);
    expect(IntakeAnswersSchema.safeParse({ ...complete, vibe: [] }).success).toBe(false);
  });
});
