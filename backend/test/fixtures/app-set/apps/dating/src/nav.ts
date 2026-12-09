import { Heart, MessageCircle, User } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Discover', icon: Heart },
  { to: '/matches', label: 'Matches', icon: MessageCircle },
  { to: '/profile', label: 'Profile', icon: User },
];
