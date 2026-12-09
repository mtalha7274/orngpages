import { BookHeart, ChefHat } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Recipes', icon: ChefHat },
  { to: '/saved', label: 'Saved', icon: BookHeart },
];
