import { Inbox, PlusSquare, Search } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Browse', icon: Search },
  { to: '/sell', label: 'Sell', icon: PlusSquare },
  { to: '/inbox', label: 'Inbox', icon: Inbox },
];
