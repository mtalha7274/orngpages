import type { SiteManifest } from '@repo/shared';
import { createContext, useContext } from 'react';
import type { RenderMode } from '../context';

/** A record as pages see it (public fields only); mirrors `PublicRecord` in `@repo/shared/app`. */
export type KitRecord = { id: string } & Record<string, unknown>;

/** DYNAMIC-SITES-PLAN DY2.2: the site's public data for this render (`AppRenderData` in `@repo/shared/app`). */
export interface KitAppData {
  currency: string;
  collections: Record<string, KitRecord[]>;
  relations: Record<string, Record<string, string>>;
  slugFields: Record<string, string>;
}

export interface KitContextValue {
  mode: RenderMode;
  /** The page being rendered, e.g. `/services`. */
  path: string;
  params?: Record<string, string>;
  manifest: SiteManifest;
  year: number;
  formEndpoint: string;
  /** CODE-EXPORT-PLAN CE2.9: the folder an exported copy is served under (`/repo/` on GitHub Pages); `Link` prefixes it. */
  basePath?: string;
  turnstileSiteKey?: string;
  /** DY2.2: set when the site has an app (`app/schema.json`). */
  data?: KitAppData;
  /** The site's money: `app/settings.json`'s currency, else the business's country's (an app without settings too). */
  currency?: string;
  /** DY2.2: on a record page (`/shop/:slug`), its record. */
  record?: { collection: string; record: KitRecord };
  /** BUILDER-ENHANCEMENTS K4: an app published on sample data (a demo): the samples every visitor starts from.
   * Mirrors `AppDemoData` in `@repo/shared/app`. */
  demo?: KitDemoData;
}

export interface KitDemoData {
  user: { id: string; email: string; role: string; name?: string } | null;
  collections: Record<string, KitRecord[]>;
}

export const KitContext = createContext<KitContextValue | null>(null);

export function useKit(): KitContextValue {
  const value = useContext(KitContext);
  if (!value) {
    throw new Error('@orngpages/site-kit components must be rendered inside a site.');
  }
  return value;
}
