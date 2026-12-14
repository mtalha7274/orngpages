import type { AccountProduct } from '@repo/shared';
import { type AiSettingDef, type AiSettingsCatalog, PAGES_AI_SETTINGS } from '@repo/shared/admin';
import { type EnvGroupName, envGroups } from '../config/env.schema';

/**
 * Each product's AI settings page (you, 2026-12-14). The core has OrngPages'; an edition adds another product's with
 * `registerAiSettings` before any process starts (the hosted one: `cloud/edition.ts`). Process-wide, like
 * `extendEnvGroup`.
 */
const catalogs = new Map<AccountProduct, AiSettingsCatalog>([['pages', PAGES_AI_SETTINGS]]);

/**
 * Adds or replaces a product's catalog. A key another product already has, or an unknown env group, is a bug. Returns
 * a function that takes it away again (tests).
 */
export function registerAiSettings(catalog: AiSettingsCatalog): () => void {
  const elsewhere = new Set(
    [...catalogs.values()]
      .filter((other) => other.product !== catalog.product)
      .flatMap((other) => other.settings.map((setting) => setting.key).concat(other.envOnly)),
  );
  for (const setting of catalog.settings) {
    if (elsewhere.has(setting.key)) {
      throw new Error(`AI setting ${setting.key} is already on another product's page`);
    }
    envGroupOf(setting);
  }
  const previous = catalogs.get(catalog.product);
  catalogs.set(catalog.product, catalog);
  return () => {
    if (previous) catalogs.set(catalog.product, previous);
    else catalogs.delete(catalog.product);
  };
}

/** The product's catalog, or null when this edition has none for it. */
export function aiSettingsCatalog(product: AccountProduct): AiSettingsCatalog | null {
  return catalogs.get(product) ?? null;
}

/** Every product's settings, for the overlay and the key lookups. */
export function allAiSettings(): AiSettingDef[] {
  return [...catalogs.values()].flatMap((catalog) => catalog.settings);
}

/** The product whose page shows the key. */
export function productOfAiSetting(key: string): AccountProduct | null {
  for (const catalog of catalogs.values()) {
    if (catalog.settings.some((setting) => setting.key === key)) return catalog.product;
  }
  return null;
}

export function envGroupOf(setting: AiSettingDef): EnvGroupName {
  const group = setting.envGroup ?? 'ai';
  if (!Object.hasOwn(envGroups, group)) {
    throw new Error(`AI setting ${setting.key} names an unknown env group "${group}"`);
  }
  return group as EnvGroupName;
}
