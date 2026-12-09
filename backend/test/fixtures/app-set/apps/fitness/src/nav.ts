import { Dumbbell, TrendingUp } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Log', icon: Dumbbell },
  { to: '/progress', label: 'Progress', icon: TrendingUp },
];

export const EXERCISES = ['Squat', 'Bench press', 'Deadlift', 'Row', 'Run'] as const;
