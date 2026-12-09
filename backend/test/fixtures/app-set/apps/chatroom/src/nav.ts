import { MessagesSquare, Users } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Chat', icon: MessagesSquare },
  { to: '/people', label: 'People', icon: Users },
];
