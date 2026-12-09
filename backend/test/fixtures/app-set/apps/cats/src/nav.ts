import { Cat, Shirt, Sun } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Today', icon: Sun },
  { to: '/wardrobe', label: 'Wardrobe', icon: Shirt },
  { to: '/judges', label: 'Judges', icon: Cat },
];

/** Average paws, one decimal, or null with no verdicts. */
export function average(paws: number[]): number | null {
  if (paws.length === 0) return null;
  return Math.round((paws.reduce((sum, value) => sum + value, 0) / paws.length) * 10) / 10;
}
