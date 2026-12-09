import { describe, expect, it } from 'vitest';
import { normalizeSocialLink, OpeningHoursSchema, SiteSettingsSchema } from './index';

describe('normalizeSocialLink', () => {
  it.each([
    ['instagram', '@crystalclearpools', 'https://instagram.com/crystalclearpools'],
    ['instagram', 'instagram.com/crystalclearpools', 'https://instagram.com/crystalclearpools'],
    ['facebook', 'http://facebook.com/CrystalClear', 'https://facebook.com/CrystalClear'],
    ['tiktok', 'crystal.clear', 'https://www.tiktok.com/@crystal.clear'],
    ['youtube', '@CrystalClearTV', 'https://www.youtube.com/@CrystalClearTV'],
    ['x', 'crystalclear', 'https://x.com/crystalclear'],
    [
      'yelp',
      'https://www.yelp.com/biz/crystal-clear-pools-austin',
      'https://www.yelp.com/biz/crystal-clear-pools-austin',
    ],
  ] as const)('%s: %s', (network, input, expected) => {
    expect(normalizeSocialLink(network, input)).toBe(expected);
  });

  it('returns null when a link cannot be built', () => {
    expect(normalizeSocialLink('yelp', 'crystal-clear')).toBeNull();
    expect(normalizeSocialLink('instagram', '   ')).toBeNull();
    expect(normalizeSocialLink('instagram', '<script>')).toBeNull();
  });
});

describe('SiteSettingsSchema', () => {
  it('accepts minimal settings and defaults socials', () => {
    expect(SiteSettingsSchema.parse({ businessName: 'Crystal Clear Pools' })).toEqual({
      businessName: 'Crystal Clear Pools',
      socials: {},
    });
  });

  it('rejects HTML and insecure links', () => {
    expect(SiteSettingsSchema.safeParse({ businessName: '<b>Pools</b>' }).success).toBe(false);
    expect(
      SiteSettingsSchema.safeParse({ businessName: 'Pools', bookingUrl: 'http://book.example' })
        .success,
    ).toBe(false);
  });

  it('requires times unless a day is closed', () => {
    expect(OpeningHoursSchema.safeParse({ day: 'sun', closed: true }).success).toBe(true);
    expect(OpeningHoursSchema.safeParse({ day: 'mon', closed: false, open: '09:00' }).success).toBe(
      false,
    );
    expect(
      OpeningHoursSchema.safeParse({ day: 'mon', closed: false, open: '09:00', close: '17:30' })
        .success,
    ).toBe(true);
  });
});
