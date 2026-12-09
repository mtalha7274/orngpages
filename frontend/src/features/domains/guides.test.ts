import { describe, expect, it } from 'vitest';
import { guideFor, REGISTRAR_GUIDES, tabFor } from './guides';

describe('registrar guides (F11.7.1)', () => {
  it('opens the detected registrar tab', () => {
    expect(tabFor('godaddy')).toBe('godaddy');
    expect(guideFor('namecheap')).toBe(REGISTRAR_GUIDES.namecheap);
  });

  it('has its own Cloudflare guide and falls back to "Other" for unknown registrars', () => {
    expect(tabFor('cloudflare')).toBe('cloudflare');
    expect(tabFor(null)).toBe('other');
    expect(guideFor(null)).toBe(REGISTRAR_GUIDES.other);
  });

  it('every guide has steps', () => {
    for (const guide of Object.values(REGISTRAR_GUIDES)) {
      expect(guide.steps.length).toBeGreaterThan(1);
    }
  });
});
