import { PRODUCT_NAME } from '@repo/shared';
import type { AdminMe, AdminMeta } from '@repo/shared/admin';
import { ChevronRight, LogOut } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router';
import { isActive, type NavItem, navFor, PRODUCTS, useProduct } from '@/lib/product-nav';
import { ProductSwitcher } from './product-switcher';
import { cx, ErrorBox } from './ui';

export { BlobMark } from './product-switcher';

/** ADMIN-PLAN §1 "Dev vs prod": the one loud thing on screen. Slate for dev data, red for production. */
export function EnvBanner({ meta }: { meta: AdminMeta }) {
  const prod = meta.appEnv === 'prod';
  return (
    <div
      className={cx(
        'sticky top-0 z-40 flex flex-wrap items-center justify-center gap-x-5 gap-y-0.5 px-4 py-2 text-xs text-paper',
        prod ? 'bg-danger' : 'bg-slate',
      )}
    >
      <span className="rounded-full bg-paper/20 px-2.5 py-0.5 font-semibold">
        {prod ? 'Production data' : 'Dev data'}
      </span>
      <span>Database {meta.database}</span>
      <span>Paddle {meta.billingMode}</span>
      <span>Dashboard {meta.appUrl.replace(/^https?:\/\//, '')}</span>
      {prod && <span className="font-semibold">Changes here reach real customers.</span>}
    </div>
  );
}

function NavItemLink({ item, compact = false }: { item: NavItem; compact?: boolean }) {
  const { pathname, search } = useLocation();
  const active = isActive(item, pathname, search);
  const link = useRef<HTMLAnchorElement>(null);
  // The open page stays in sight in a sidebar that scrolls (a page under More, on a short screen).
  useEffect(() => {
    if (active) link.current?.scrollIntoView?.({ block: 'nearest' });
  }, [active]);
  return (
    <Link
      ref={link}
      to={item.to}
      aria-current={active ? 'page' : undefined}
      className={cx(
        'flex items-center gap-2.5 rounded-full text-sm whitespace-nowrap transition-colors',
        compact ? 'px-3 py-1.5' : 'px-3.5 py-2',
        active
          ? 'bg-panel font-semibold text-ink shadow-soft'
          : 'text-muted hover:bg-mist hover:text-ink',
      )}
    >
      {!compact && <item.icon className="size-4" aria-hidden />}
      {item.label}
    </Link>
  );
}

/**
 * The product's main pages, then the rest under "More", folded until opened (you, 2026-12-07: the important pages
 * first, the rest a click away). Open by itself while one of its pages is open.
 */
function SidebarNav({ main, more }: { main: NavItem[]; more: NavItem[] }) {
  const { pathname, search } = useLocation();
  const inMore = more.some((item) => isActive(item, pathname, search));
  const [opened, setOpened] = useState(false);
  const open = opened || inMore;
  return (
    <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3" aria-label="Admin">
      {main.map((item) => (
        <NavItemLink key={item.to} item={item} />
      ))}
      {more.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={open}
            disabled={inMore}
            onClick={() => setOpened((value) => !value)}
            className="mt-2 flex items-center gap-2.5 rounded-full px-3.5 py-2 text-left text-sm text-muted transition-colors hover:bg-mist hover:text-ink disabled:hover:bg-transparent"
          >
            <ChevronRight
              aria-hidden
              className={cx('size-4 transition-transform duration-200', open && 'rotate-90')}
            />
            More
          </button>
          <div
            inert={!open}
            className={cx(
              'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
              open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
            )}
          >
            <div className="flex min-h-0 flex-col gap-1 overflow-hidden">
              {more.map((item) => (
                <NavItemLink key={item.to} item={item} />
              ))}
            </div>
          </div>
        </>
      )}
    </nav>
  );
}

export function Layout({
  me,
  meta,
  onSignOut,
  signOutError,
}: {
  me: AdminMe;
  meta: AdminMeta;
  onSignOut: () => void;
  signOutError: Error | null;
}) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [product, setProduct] = useProduct();
  const nav = navFor(product);
  const switchTo = (next: typeof product) => {
    setProduct(next);
    void navigate(navFor(next).home);
  };
  return (
    <div className="min-h-dvh">
      <EnvBanner meta={meta} />
      <div className="flex">
        <aside className="border-line/70 sticky top-8 hidden h-[calc(100dvh-2rem)] w-60 shrink-0 flex-col border-r bg-sidebar md:flex">
          {PRODUCTS.length > 1 ? (
            <div className="px-2.5 pt-3 pb-4">
              <ProductSwitcher product={product} onChange={switchTo} />
            </div>
          ) : (
            <div className="px-5 pt-5 pb-4 text-[0.9375rem] font-semibold">
              {PRODUCT_NAME} admin
            </div>
          )}
          <SidebarNav main={nav.main} more={nav.more} />
          <div className="rounded-card bg-panel/70 m-3 px-4 py-3 text-xs text-muted">
            <div className="truncate font-medium text-ink" title={me.email}>
              {me.email}
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="mt-1.5 inline-flex items-center gap-1.5 rounded-full hover:text-ink"
            >
              <LogOut className="size-3.5" aria-hidden /> Sign out
            </button>
          </div>
        </aside>
        <div className="min-w-0 flex-1">
          <header className="border-line/70 flex items-center justify-between gap-3 border-b bg-sidebar px-4 py-2.5 md:hidden">
            <div className="min-w-0">
              {PRODUCTS.length > 1 ? (
                <ProductSwitcher product={product} onChange={switchTo} compact />
              ) : (
                <span className="text-sm font-semibold">{PRODUCT_NAME} admin</span>
              )}
            </div>
            <button type="button" onClick={onSignOut} className="text-xs text-muted">
              Sign out
            </button>
          </header>
          {/* Phones: one scrolling row, the main pages first. */}
          <nav
            className="border-line/70 flex gap-1 overflow-x-auto border-b bg-sidebar px-3 pb-2 md:hidden"
            aria-label="Admin"
          >
            {[...nav.main, ...nav.more].map((item) => (
              <NavItemLink key={item.to} item={item} compact />
            ))}
          </nav>
          {/* Keyed by path: one quiet rise per page, nothing per card. */}
          <main key={pathname} className="mx-auto max-w-7xl animate-page px-4 py-8 md:px-10">
            {signOutError && (
              <div className="mb-4 transition-opacity duration-200 motion-reduce:transition-none starting:opacity-0">
                <ErrorBox error={signOutError} />
              </div>
            )}
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  );
}
