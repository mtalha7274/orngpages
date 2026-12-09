import {
  Activity,
  BarChart3,
  Bot,
  Gauge,
  LayoutTemplate,
  ScrollText,
  Server,
  ToggleRight,
} from 'lucide-react';
import type { NavItem } from './types';

/** The core admin's pages (OPEN-SOURCE-PLAN OS1.3), for an edition's nav. */
export const CORE_NAV = {
  aiSettings: { to: '/ai-settings', label: 'AI settings', icon: Bot },
  templates: { to: '/templates', label: 'Templates', icon: LayoutTemplate },
  features: { to: '/features', label: 'Features', icon: ToggleRight },
  usage: { to: '/usage', label: 'AI usage', icon: BarChart3 },
  quality: { to: '/quality', label: 'AI quality', icon: Gauge },
  runs: { to: '/runs', label: 'Agent runs', icon: Activity },
  audit: { to: '/audit', label: 'Audit log', icon: ScrollText },
  system: { to: '/system', label: 'System', icon: Server },
} satisfies Record<string, NavItem>;
