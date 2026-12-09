import { CalendarCheck, Flame, Plus } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Today', icon: CalendarCheck },
  { to: '/new', label: 'New', icon: Plus },
  { to: '/streaks', label: 'Streaks', icon: Flame },
];
