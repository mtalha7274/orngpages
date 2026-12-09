import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { previewLabel, verifyPreviewLabel } from './preview-token';

const ID = '0192f3a4-5b6c-7d8e-9f01-23456789abcd';
const SECRET = 'a-long-enough-test-secret';

describe('preview labels (PREVIEW-PLAN V1.2)', () => {
  it('round-trips and stays the same within the hour', () => {
    const now = Date.UTC(2026, 8, 26, 10, 5);
    const { label } = previewLabel(ID, SECRET, now);
    expect(verifyPreviewLabel(label, SECRET, now)).toBe(ID);
    expect(previewLabel(ID, SECRET, now + 10 * 60 * 1000).label).toBe(label);
  });

  // DEPLOY-PLAN H4.3: `<label>--preview` is one DNS label: at most 63 characters of a-z, 0-9 and hyphens.
  it('keeps `<label>--preview` a valid DNS label for any id and expiry', () => {
    const ids = [
      ID,
      '00000000-0000-0000-0000-000000000000',
      'ffffffff-ffff-ffff-ffff-ffffffffffff',
      ...Array.from({ length: 200 }, () => randomUUID()),
    ];
    const times = [Date.UTC(2026, 0, 1), Date.UTC(2099, 11, 31), Date.UTC(2999, 0, 1)];
    for (const id of ids) {
      for (const now of times) {
        const { label } = previewLabel(id, SECRET, now);
        const host = `${label}--preview`;
        expect(host.length).toBeLessThanOrEqual(63);
        expect(host).toMatch(/^[a-z0-9]+--preview$/);
        expect(verifyPreviewLabel(label, SECRET, now)).toBe(id);
      }
    }
  });

  it('accepts an uppercased label (DNS names are case-insensitive)', () => {
    const now = Date.UTC(2026, 8, 26, 10, 5);
    const { label } = previewLabel(ID, SECRET, now);
    expect(verifyPreviewLabel(label.toUpperCase(), SECRET, now)).toBe(ID);
  });

  it('rejects a forged, tampered or expired label', () => {
    const now = Date.UTC(2026, 8, 26, 10, 5);
    const { label, expiresAt } = previewLabel(ID, SECRET, now);
    expect(verifyPreviewLabel(label, 'another-secret-entirely', now)).toBeNull();
    expect(
      verifyPreviewLabel(
        label.replace(/.$/, (c) => (c === '0' ? '1' : '0')),
        SECRET,
        now,
      ),
    ).toBeNull();
    // Another project's id with this label's expiry and signature.
    expect(
      verifyPreviewLabel(
        `${previewLabel(randomUUID(), SECRET, now).label.slice(0, 26)}${label.slice(26)}`,
        SECRET,
        now,
      ),
    ).toBeNull();
    expect(verifyPreviewLabel(label, SECRET, expiresAt.getTime() + 1)).toBeNull();
    expect(verifyPreviewLabel('not-a-label', SECRET, now)).toBeNull();
    expect(verifyPreviewLabel(`${label}x`, SECRET, now)).toBeNull();
  });
});
