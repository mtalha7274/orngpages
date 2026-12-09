import { ListChecks, Trophy } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Quiz', icon: ListChecks },
  { to: '/scores', label: 'Scores', icon: Trophy },
];
