import { describe, expect, it } from 'vitest';
import { getSectionDefinition } from './registry';
import { mapContentToVariant } from './map-variant';

describe('mapContentToVariant', () => {
  it('drops fields the target variant schema does not recognize', () => {
    const definition = getSectionDefinition('hero');
    // Every real hero field happens to be valid across all its variants (variant schemas only ever
    // tighten optionality, never add new keys) — "leftoverField" stands in for a field from some other,
    // unrelated shape that has no business surviving a variant switch.
    const content = {
      headline: 'Sparkling pools',
      headlineSize: 'default' as const,
      primaryCta: { label: 'Call', target: 'tel:+15125550142' },
      leftoverField: 'should not survive',
    };
    const mapped = mapContentToVariant(definition, 'centered', content) as Record<string, unknown>;
    expect(mapped.headline).toBe('Sparkling pools');
    expect(mapped.leftoverField).toBeUndefined();
  });

  it('is a no-op when the content already satisfies the target variant', () => {
    const definition = getSectionDefinition('hero');
    const content = {
      headline: 'Sparkling pools',
      headlineSize: 'default' as const,
      primaryCta: { label: 'Call', target: 'tel:+15125550142' },
    };
    const mapped = mapContentToVariant(definition, 'centered', content);
    expect(mapped).toEqual(content);
  });
});
