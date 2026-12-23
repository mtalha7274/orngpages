import type { CapabilityId } from '@repo/shared/app';
import {
  ChartLine,
  Database,
  FolderOpen,
  Inbox,
  KeyRound,
  type LucideIcon,
  MessageCircle,
  Search,
  ShoppingBag,
  Sparkles,
  Users,
} from 'lucide-react';

/** How each capability looks in the panel and the picker, and the panel page it opens (if it has one). */
export const CAPABILITY_UI: Record<CapabilityId, { icon: LucideIcon; path?: string }> = {
  leads: { icon: Inbox, path: 'contacts' },
  analytics: { icon: ChartLine, path: 'analytics' },
  seo: { icon: Search, path: 'seo' },
  // Under Integrations (EB6.17), so no tab of its own.
  chatbot: { icon: MessageCircle },
  database: { icon: Database, path: 'database' },
  users: { icon: Users, path: 'users' },
  files: { icon: FolderOpen, path: 'files' },
  ai: { icon: Sparkles, path: 'ai' },
  secrets: { icon: KeyRound, path: 'secrets' },
  // STORE-REMOVAL-PLAN SX2: retired, so no tab to open.
  store: { icon: ShoppingBag },
};
