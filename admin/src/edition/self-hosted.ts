import { CORE_NAV } from './core-nav';
import type { AdminEdition } from './types';

/** OPEN-SOURCE-PLAN OS1.3: a self-hosted install's admin: one owner, the core's pages only. */
export const EDITION: AdminEdition = {
  nav: {
    pages: {
      home: '/ai-settings',
      main: [CORE_NAV.aiSettings, CORE_NAV.templates, CORE_NAV.features, CORE_NAV.usage],
      more: [CORE_NAV.quality, CORE_NAV.runs, CORE_NAV.audit, CORE_NAV.system],
    },
  },
  only: {},
  routes: [],
  pages: { user: false, site: false, chat: false },
  perAccountFeatures: false,
};
