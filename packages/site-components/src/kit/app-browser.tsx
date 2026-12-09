/* oxlint-disable no-underscore-dangle -- These protocol globals are shared with compiled site bundles. */
import * as React from 'react';
import { closeMenus, enhanceContactForm, loadTurnstile } from '../runtime/enhance';
import { PreviewViewAs, setDemo, setWarmRender } from './app-client';
import { setSourceStamps } from './jsx-dev-runtime';
import { setPageMoney } from './money';
import * as JsxRuntime from 'react/jsx-runtime';
import { createRoot, type Root } from 'react-dom/client';
import { matchAppRoute } from '@repo/shared';
import * as Kit from './index';
import * as JsxDevRuntime from './jsx-dev-runtime';
import { KitContext, type KitContextValue } from './context';
import type { SiteBundle } from './render';
import { APP_NAVIGATED_EVENT, appLinkTarget, currentAppPath } from './app-router';

const globals = globalThis as unknown as {
  __ORNGPAGES_VENDOR__: unknown;
  __ORNGPAGES_SITE__: SiteBundle;
  /** CLEAN-APPS-PLAN CL2.3: the preview calls this after it loaded a newly saved version's code. */
  __ORNGPAGES_APP__?: { remount: () => boolean };
};
globals.__ORNGPAGES_VENDOR__ = {
  modules: {
    react: React,
    'react/jsx-runtime': JsxRuntime,
    'react/jsx-dev-runtime': JsxDevRuntime,
    '@orngpages/site-kit': Kit,
  },
};

function Enhancements({ children }: { children: React.ReactNode }) {
  React.useEffect(() => {
    const enhanced = new WeakSet<HTMLFormElement>();
    const scan = () => {
      for (const form of document.querySelectorAll<HTMLFormElement>(
        '#orngpages-app form[data-contact-form]',
      ))
        if (!enhanced.has(form)) {
          enhanced.add(form);
          enhanceContactForm(form);
        }
      loadTurnstile();
    };
    closeMenus();
    const observer = new MutationObserver(scan);
    observer.observe(document.getElementById('orngpages-app')!, { childList: true, subtree: true });
    scan();
    return () => observer.disconnect();
  }, []);
  return children;
}

/**
 * While a sign-in screen shows, an app's frame hides its tabs: there's nowhere to go before signing in. Today's frames
 * do it themselves (`useSignInShowing`); this covers frames saved before that, whose SignInCard has the
 * `sign-in-email` field, and a kit `<SignIn />` placed inside any frame (`data-orngpages-signin`).
 */
const SIGN_IN_FRAME_CSS =
  'html:is([data-orngpages-signin],:has(#sign-in-email)) :is(nav[aria-label="App tabs"],nav[aria-label="App"]){display:none!important}';

/**
 * CLEAN-APPS-PLAN CL2.1: the app's pages switch in place. A link to another app page changes the address and the
 * page under the same Layout, so the header, the signed-in state and the scroll don't jump the way a full page load
 * did. Links to the site's static pages, other sites, new tabs and downloads load normally.
 */
function App({ bundle, options }: { bundle: SiteBundle; options: KitContextValue }) {
  const [path, setPath] = React.useState(currentAppPath);
  React.useEffect(() => {
    const sync = () => setPath(currentAppPath());
    const onClick = (event: MouseEvent) => {
      const target = appLinkTarget(event, options.manifest);
      if (!target) return;
      event.preventDefault();
      if (`${target.pathname}${target.search}` !== `${location.pathname}${location.search}`) {
        history.pushState(null, '', target.href);
      }
      sync();
      if (target.hash) document.getElementById(target.hash.slice(1))?.scrollIntoView();
      else window.scrollTo({ top: 0, behavior: 'instant' });
    };
    document.addEventListener('click', onClick);
    window.addEventListener('popstate', sync);
    return () => {
      document.removeEventListener('click', onClick);
      window.removeEventListener('popstate', sync);
    };
  }, [options.manifest]);
  const match = matchAppRoute(options.manifest, path);
  const title = match ? match.page.title || options.manifest.name : null;
  React.useEffect(() => {
    if (title === null) return;
    document.title = title;
    window.dispatchEvent(new CustomEvent(APP_NAVIGATED_EVENT, { detail: { path } }));
  }, [title, path]);
  // The re-render that mounted the new code's screens has landed: they've read their last data.
  React.useEffect(() => setWarmRender(false));
  const Page = match ? bundle.pages[match.page.path] : undefined;
  if (!match || !Page) return <p>Page not found</p>;
  const { Layout } = bundle;
  return (
    <KitContext value={{ ...options, path, params: match.params }}>
      <Enhancements>
        <style>{SIGN_IN_FRAME_CSS}</style>
        <Layout>
          {/* Inside the Layout: a signed-out visitor sees the site's header and footer around the sign-in. */}
          <Kit.AppAccess access={match.page.access ?? 'public'}>
            <Page key={path} />
          </Kit.AppAccess>
        </Layout>
        {/* J5: the builder's preview only (the server sends a demo member there alone). */}
        {options.mode === 'preview' && <PreviewViewAs />}
        {/* K4: a demo publish says so, quietly. */}
        {options.demo && <DemoNote />}
      </Enhancements>
    </KitContext>
  );
}

/** K4: a small, quiet note on a demo publish: the samples are samples and changes stay in this browser. */
function DemoNote() {
  return (
    <div
      role="note"
      data-orngpages-demo=""
      style={{
        position: 'fixed',
        top: 8,
        left: '50%',
        transform: 'translateX(-50%)',
        zIndex: 2147483000,
        padding: '4px 10px',
        borderRadius: 999,
        background: 'rgba(17, 17, 17, 0.72)',
        color: '#fff',
        font: '500 11px/1.4 system-ui, -apple-system, sans-serif',
        letterSpacing: '0.01em',
        pointerEvents: 'none',
        whiteSpace: 'nowrap',
        backdropFilter: 'blur(6px)',
      }}
    >
      Demo · your changes stay in this browser
    </div>
  );
}

let root: Root | null = null;
function render(): boolean {
  const container = document.getElementById('orngpages-app');
  const config = document.getElementById('orngpages-app-config');
  if (!container || !config) return false;
  const options = JSON.parse(config.textContent ?? '{}') as KitContextValue;
  setSourceStamps(options.mode === 'preview');
  // K4: a demo answers every data call in the browser, from its sample data (before any screen asks).
  setDemo(options.demo);
  // `formatMoney(amount)` in the screens' code shows the site's currency.
  setPageMoney(options.currency ?? options.data?.currency, options.manifest?.locale);
  root ??= createRoot(container);
  root.render(<App bundle={globals.__ORNGPAGES_SITE__} options={options} />);
  return true;
}
globals.__ORNGPAGES_APP__ = {
  // BU6.8: the screens mounted by this re-render start from their last data instead of blanking (setWarmRender).
  remount: () => {
    setWarmRender(true);
    const rendered = render();
    if (!rendered) setWarmRender(false);
    return rendered;
  },
};
// Deferred: this runs while the document is `interactive`, before the site's own bundle (the next deferred script)
// has defined its pages, so wait for DOMContentLoaded unless the page has fully loaded already.
if (document.readyState === 'complete') render();
else document.addEventListener('DOMContentLoaded', render, { once: true });
