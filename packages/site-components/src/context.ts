import type { RenderAsset, Section, SiteSettings } from '@repo/shared';
import { createContext, useContext } from 'react';

export type RenderMode = 'preview' | 'static';

export interface SiteRenderContextValue {
  mode: RenderMode;
  /** Visible sections in page order. */
  sections: readonly Section[];
  assets: Readonly<Record<string, RenderAsset>>;
  siteSettings: SiteSettings;
  /** The section whose main heading is the page's single <h1>: the hero, or the navbar when there is no hero. */
  pageTitleSectionId: string | null;
  /** Copyright year. Passed in (not read from the clock) so published output is deterministic. */
  year: number;
  /** Where contact forms post (same-origin on published sites). */
  formEndpoint: string;
  turnstileSiteKey?: string;
}

export const SiteRenderContext = createContext<SiteRenderContextValue | null>(null);

export function useSiteRender(): SiteRenderContextValue {
  const value = useContext(SiteRenderContext);
  if (!value) {
    throw new Error('Site components must be rendered inside <SiteRenderer>.');
  }
  return value;
}
