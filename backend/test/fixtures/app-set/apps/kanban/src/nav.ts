import { LayoutGrid, Plus } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Board', icon: LayoutGrid },
  { to: '/new', label: 'New card', icon: Plus },
];
