import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { previewLabel, verifyPreviewLabel } from './preview-token';

const ID = '0192f3a4-5b6c-7d8e-9f01-23456789abcd';
const SECRET = 'a-long-enough-test-secret';

/** No epoch bumped yet (every project before TEAMS-PLAN TM1.2). */
const epochZero = () => Promise.resolve(0);
/** One bump later. */
const epochOne = () => Promise.resolve(1);

describe('preview labels (PREVIEW-PLAN V1.2)', () => {
  it('round-trips and stays the same within the hour', async () => {
    const now = Date.UTC(2026, 8, 26, 10, 5);
    const { label } = previewLabel(ID, SECRET, now);
    expect(await verifyPreviewLabel(label, SECRET, epochZero, now)).toBe(ID);
    expect(previewLabel(ID, SECRET, now + 10 * 60 * 1000).label).toBe(label);
  });

  // DEPLOY-PLAN H4.3: `<label>--preview` is one DNS label: at most 63 characters of a-z, 0-9 and hyphens.
  it('keeps `<label>--preview` a valid DNS label for any id and expiry', async () => {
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
        // oxlint-disable-next-line no-await-in-loop -- resolves at once (epochZero), in order with its expectations
        expect(await verifyPreviewLabel(label, SECRET, epochZero, now)).toBe(id);
      }
    }
  });

  it('accepts an uppercased label (DNS names are case-insensitive)', async () => {
    const now = Date.UTC(2026, 8, 26, 10, 5);
    const { label } = previewLabel(ID, SECRET, now);
    expect(await verifyPreviewLabel(label.toUpperCase(), SECRET, epochZero, now)).toBe(ID);
  });

  it('rejects a forged, tampered or expired label', async () => {
    const now = Date.UTC(2026, 8, 26, 10, 5);
    const { label, expiresAt } = previewLabel(ID, SECRET, now);
    expect(await verifyPreviewLabel(label, 'another-secret-entirely', epochZero, now)).toBeNull();
    expect(
      await verifyPreviewLabel(
        label.replace(/.$/, (c) => (c === '0' ? '1' : '0')),
        SECRET,
        epochZero,
        now,
      ),
    ).toBeNull();
    // Another project's id with this label's expiry and signature.
    expect(
      await verifyPreviewLabel(
        `${previewLabel(randomUUID(), SECRET, now).label.slice(0, 26)}${label.slice(26)}`,
        SECRET,
        epochZero,
        now,
      ),
    ).toBeNull();
    expect(await verifyPreviewLabel(label, SECRET, epochZero, expiresAt.getTime() + 1)).toBeNull();
    expect(await verifyPreviewLabel('not-a-label', SECRET, epochZero, now)).toBeNull();
    expect(await verifyPreviewLabel(`${label}x`, SECRET, epochZero, now)).toBeNull();
  });

  it('ends every earlier address once the epoch is bumped (TEAMS-PLAN TM1.2)', async () => {
    const now = Date.UTC(2026, 8, 26, 10, 5);
    const before = previewLabel(ID, SECRET, now).label;
    const after = previewLabel(ID, SECRET, now, 1).label;
    // The same hour's address is a different one after the bump.
    expect(after).not.toBe(before);
    expect(await verifyPreviewLabel(before, SECRET, epochOne, now)).toBeNull();
    expect(await verifyPreviewLabel(after, SECRET, epochOne, now)).toBe(ID);
    expect(await verifyPreviewLabel(after, SECRET, epochZero, now)).toBeNull();
  });
});
