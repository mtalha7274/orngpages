import { appAllowance, appEmailAllowance } from '@repo/shared/plans';
import { describe, expect, it } from 'vitest';
import type { AppConfigService } from '../config/app-config.service';
import { meterLimit, ownerAllowance, ownerEmailAllowance } from './install-limits';

const config = (core: { SINGLE_OWNER: boolean; UPLOADS_LIMIT_GB?: number }) =>
  ({ get: () => core }) as unknown as AppConfigService;

describe('install limits (OPEN-SOURCE-PLAN OS1.4)', () => {
  it("keeps the plan's pools on the hosted product", () => {
    const hosted = config({ SINGLE_OWNER: false });
    expect(ownerAllowance(hosted, 'live', 'pro')).toEqual(appAllowance('live', 'pro'));
    expect(ownerAllowance(hosted, 'preview', null)).toEqual(appAllowance('preview', null));
    expect(ownerEmailAllowance(hosted, 'starter')).toBe(appEmailAllowance('starter'));
  });

  it('has no limits on a single-owner install', () => {
    const install = config({ SINGLE_OWNER: true });
    for (const env of ['live', 'preview'] as const) {
      const allowance = ownerAllowance(install, env, 'pro');
      expect(allowance.records).toBe(Number.POSITIVE_INFINITY);
      expect(allowance.accounts).toBe(Number.POSITIVE_INFINITY);
      expect(allowance.storageBytes).toBe(Number.POSITIVE_INFINITY);
    }
    expect(ownerEmailAllowance(install, 'pro')).toBe(Number.POSITIVE_INFINITY);
  });

  it("caps a single-owner install's live uploads at UPLOADS_LIMIT_GB, if set", () => {
    const install = config({ SINGLE_OWNER: true, UPLOADS_LIMIT_GB: 50 });
    expect(ownerAllowance(install, 'live', 'pro').storageBytes).toBe(50 * 1024 ** 3);
    // Preview test data stays uncapped: small, and the owner's own.
    expect(ownerAllowance(install, 'preview', 'pro').storageBytes).toBe(Number.POSITIVE_INFINITY);
  });

  it('sends no limit as null (JSON has no Infinity)', () => {
    expect(meterLimit(Number.POSITIVE_INFINITY)).toBeNull();
    expect(meterLimit(2_500)).toBe(2_500);
  });
});
