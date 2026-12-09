import { CalendarDays, CalendarPlus, Scissors } from 'lucide-react';
import type { NavItem } from './components/app/AppShell';

export const NAV: NavItem[] = [
  { to: '/', label: 'Book', icon: CalendarPlus },
  { to: '/bookings', label: 'My bookings', icon: CalendarDays },
  { to: '/today', label: 'Today', icon: Scissors },
];

export const OPENING = [
  '09:00',
  '09:30',
  '10:00',
  '10:30',
  '11:00',
  '11:30',
  '13:00',
  '13:30',
  '14:00',
  '14:30',
  '15:00',
  '15:30',
  '16:00',
  '16:30',
];
