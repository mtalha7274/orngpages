import type { ServiceIcon } from '@repo/shared';
import {
  Briefcase,
  Calendar,
  Camera,
  Clock,
  Droplets,
  Dumbbell,
  Hammer,
  Heart,
  House,
  Leaf,
  type LucideIcon,
  Paintbrush,
  PawPrint,
  Phone,
  Scissors,
  ShieldCheck,
  Sparkles,
  Star,
  Truck,
  Utensils,
  Wrench,
} from 'lucide-react';
import { cx } from '../utils/cx';

const SERVICE_ICON_COMPONENTS: Readonly<Record<ServiceIcon, LucideIcon>> = {
  sparkles: Sparkles,
  droplets: Droplets,
  wrench: Wrench,
  hammer: Hammer,
  leaf: Leaf,
  scissors: Scissors,
  paintbrush: Paintbrush,
  home: House,
  'shield-check': ShieldCheck,
  clock: Clock,
  star: Star,
  heart: Heart,
  dumbbell: Dumbbell,
  camera: Camera,
  'paw-print': PawPrint,
  utensils: Utensils,
  truck: Truck,
  phone: Phone,
  calendar: Calendar,
  briefcase: Briefcase,
};

/** Decorative service icon rendered as inline SVG. */
export function Icon({
  name,
  className,
  sourceStamp,
}: {
  name: ServiceIcon;
  className?: string;
  /** The code-site preview's source stamp (edit mode). */
  sourceStamp?: string;
}) {
  const Component = SERVICE_ICON_COMPONENTS[name];
  return (
    <Component
      aria-hidden="true"
      focusable="false"
      strokeWidth={1.75}
      className={cx('icon', className)}
      data-orngpages-src={sourceStamp}
    />
  );
}
