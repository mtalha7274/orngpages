import type { AccountProduct } from '@repo/shared';
import type { LucideIcon } from 'lucide-react';
import type { RouteObject } from 'react-router';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
}

/** A product's pages: the ones used most, then the rest behind "More". */
export interface ProductNav {
  main: NavItem[];
  more: NavItem[];
  /** Where choosing the product in the switcher goes, and where the admin opens. */
  home: string;
}

/**
 * OPEN-SOURCE-PLAN OS1.3: what an edition adds to the core's admin. The core has AI settings, templates, features,
 * AI usage and quality, agent runs, the audit log and System; the hosted product (`cloud/edition.tsx`) adds its
 * operator pages and OrngBot. `@edition` resolves to the hosted edition when `src/cloud/` is there, else to
 * `edition/self-hosted.ts` (`ORNGPAGES_EDITION=self-hosted` forces it).
 */
export interface AdminEdition {
  /** Each product's nav; the product switcher shows when there is more than one. */
  nav: { pages: ProductNav } & Partial<Record<AccountProduct, ProductNav>>;
  /** Paths that belong to one product only (a page under one of these, like `/sites/:id`, too). */
  only: Partial<Record<AccountProduct, readonly string[]>>;
  /** The edition's own pages, under the signed-in shell. */
  routes: RouteObject[];
  /** Which of an account's, a site's and a chat's pages exist; where one doesn't, the core shows plain text. */
  pages: { user: boolean; site: boolean; chat: boolean };
  /** Features can be switched for chosen accounts (an accounts search); else only for everyone. */
  perAccountFeatures: boolean;
}
