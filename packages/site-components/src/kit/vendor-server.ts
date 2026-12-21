// Vendor bundle evaluated inside the prerender isolate (CODE-SITE-PLAN C7.1): React, the kit and the renderer,
// exposed on `globalThis.__ORNGPAGES_VENDOR__` for site bundles built with the kit's module shims.
// oxlint-disable-next-line import/no-unassigned-import -- polyfills must run before React loads
import './isolate-polyfills';
import * as React from 'react';
import * as JsxRuntime from 'react/jsx-runtime';
import * as Kit from './index';
import * as JsxDevRuntime from './jsx-dev-runtime';
import { renderSitePage, renderSiteShell } from './render';
import { supabaseStandIn } from './supabase-stand-in';

// oxlint-disable-next-line no-underscore-dangle -- the global name site bundles are compiled against
(globalThis as Record<string, unknown>).__ORNGPAGES_VENDOR__ = {
  modules: {
    react: React,
    'react/jsx-runtime': JsxRuntime,
    'react/jsx-dev-runtime': JsxDevRuntime,
    '@orngpages/site-kit': Kit,
    // EXTERNAL-BACKEND-PLAN EB3.2: pages render without a network, so the client answers nothing here.
    '@supabase/supabase-js': supabaseStandIn,
  },
  renderSitePage,
  renderSiteShell,
};
