import {
  type AppAllowance,
  appAllowance,
  appEmailAllowance,
  type PlanId,
} from '@repo/shared/plans';
import type { AppConfigService } from '../config/app-config.service';

const GB = 1024 ** 3;

/**
 * OPEN-SOURCE-PLAN OS1.4 (you, 2026-12-09): a single-owner install (self-hosted) has no plan limits. It's the owner's
 * own server and AI key, so projects, live sites, records, visitor accounts and app emails have no cap. The one limit
 * is `UPLOADS_LIMIT_GB`, if the owner sets it: the most the live files may take (visitors' uploads and the owner's
 * photos, all projects), so a runaway app can't fill the disk. The rate limits that guard against bots stay.
 */
export function hasPlanLimits(config: AppConfigService): boolean {
  return !config.get('core').SINGLE_OWNER;
}

/** What the owner's apps may hold in one data env: the plan's pools, or none on a single-owner install. The per-project
 * safety ceilings are multiples of it, so they go with it. */
export function ownerAllowance(
  config: AppConfigService,
  env: 'live' | 'preview',
  plan: PlanId | null,
): AppAllowance {
  if (hasPlanLimits(config)) {
    return appAllowance(env, plan);
  }
  const uploadsGb = config.get('core').UPLOADS_LIMIT_GB;
  return {
    records: Number.POSITIVE_INFINITY,
    accounts: Number.POSITIVE_INFINITY,
    storageBytes:
      env === 'live' && uploadsGb !== undefined ? uploadsGb * GB : Number.POSITIVE_INFINITY,
  };
}

/** The app emails a month the owner's apps may send before they cost credits; none on a single-owner install (its
 * own Resend account). */
export function ownerEmailAllowance(config: AppConfigService, plan: PlanId | null): number {
  return hasPlanLimits(config) ? appEmailAllowance(plan) : Number.POSITIVE_INFINITY;
}

/** A limit as the dashboard's meters get it: null for none (JSON has no Infinity). */
export function meterLimit(limit: number): number | null {
  return Number.isFinite(limit) ? limit : null;
}
