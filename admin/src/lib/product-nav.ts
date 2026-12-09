import type { AccountProduct } from '@repo/shared';
import { useEffect, useState } from 'react';
import { useLocation } from 'react-router';
import { EDITION } from '@edition';
import type { NavItem, ProductNav } from '@/edition/types';

export type { NavItem, ProductNav };

/** The products this admin switches between (OrngPages only, self-hosted). */
export const PRODUCTS = Object.keys(EDITION.nav) as AccountProduct[];

/** A product's nav, or OrngPages' when this edition doesn't have it. */
export function navFor(product: AccountProduct): ProductNav {
  return EDITION.nav[product] ?? EDITION.nav.pages;
}

const under = (pathname: string, prefix: string) =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

/** The product a page belongs to, or null for a page that serves both (users, the audit log, System). */
export function productForUrl(pathname: string, search: string): AccountProduct | null {
  if (pathname === '/') return 'pages';
  if (pathname === '/users') {
    const product = new URLSearchParams(search).get('product');
    return product === 'pages' || (product === 'bot' && PRODUCTS.includes('bot')) ? product : null;
  }
  for (const product of PRODUCTS) {
    if ((EDITION.only[product] ?? []).some((prefix) => under(pathname, prefix))) return product;
  }
  return null;
}

const STORAGE_KEY = 'admin-product';

function readStored(): AccountProduct {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'bot' && PRODUCTS.includes('bot')
      ? 'bot'
      : 'pages';
  } catch {
    return 'pages';
  }
}

/**
 * The product the admin shows: the open page's when it belongs to one, else the one chosen last (kept in this
 * browser). Opening a page of the other product switches to it.
 */
export function useProduct(): [AccountProduct, (product: AccountProduct) => void] {
  const { pathname, search } = useLocation();
  const [chosen, setChosen] = useState<AccountProduct>(readStored);
  const fromUrl = productForUrl(pathname, search);
  // Adjusted while rendering (React's way to follow new props), so the nav never shows the other product first.
  if (fromUrl && fromUrl !== chosen) setChosen(fromUrl);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, chosen);
    } catch {
      // Private mode: the choice just isn't remembered.
    }
  }, [chosen]);
  return [chosen, setChosen];
}

/** Whether a nav item is the open page (a Users link also matches its product filter). */
export function isActive(item: NavItem, pathname: string, search: string): boolean {
  const [path, query] = item.to.split('?');
  if (item.end || path === '/') return pathname === path;
  if (!under(pathname, path!)) return false;
  if (!query || pathname !== path) return true;
  const want = new URLSearchParams(query).get('product');
  const have = new URLSearchParams(search).get('product');
  return have === null || have === want;
}
