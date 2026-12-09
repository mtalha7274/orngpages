import { Boxes, PackagePlus } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Stock', icon: Boxes },
  { to: '/add', label: 'Add', icon: PackagePlus },
];
