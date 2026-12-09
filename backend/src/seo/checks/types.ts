import { belongsInSearch } from '../render/search-rules';
import type {
  SearchSettings,
  SeoFinding,
  SiteManifest,
  SitePage,
  SiteSettings,
} from '@repo/shared';

/** What every check reads: the draft as it would publish (so "Check again" shows a fix at once). */
export interface SeoCheckInput {
  manifest: SiteManifest;
  /** Rendered HTML per page path. */
  pages: Record<string, string>;
  files: ReadonlyMap<string, string>;
  settings: SiteSettings;
  search: SearchSettings;
  /** The project's intent: apps aren't local businesses. */
  kind?: 'website' | 'app' | 'mixed';
  published: boolean;
  brokenLinks: { path: string; hits: number }[];
}

/** ANALYTICS-SEO-PLAN AS4.2: one check; plain code, never AI. */
export interface SeoCheck {
  id: string;
  run(input: SeoCheckInput): SeoFinding[];
}

/** Pages that should be in search (`belongsInSearch`). */
export function searchPages(manifest: SiteManifest): SitePage[] {
  return manifest.pages.filter(belongsInSearch);
}

export function pageName(page: SitePage): string {
  return page.path === '/' ? 'home page' : `${page.navLabel ?? page.title} page`;
}

/** Visible text of a rendered page (no tags, scripts or styles). */
export function visibleText(html: string): string {
  return html
    .replaceAll(/<(script|style|template)\b[\s\S]*?<\/\1>/gi, ' ')
    .replaceAll(/<[^>]+>/g, ' ')
    .replaceAll(/&[a-z#0-9]+;/gi, ' ')
    .replaceAll(/\s+/g, ' ')
    .trim();
}
