import type { SocialNetwork } from '@repo/shared';
import { Globe } from 'lucide-react';
import {
  type SimpleIcon,
  siFacebook,
  siGoogle,
  siInstagram,
  siTiktok,
  siX,
  siYelp,
  siYoutube,
} from 'simple-icons';
import { cx } from '../utils/cx';

// LinkedIn is not in simple-icons (trademark request), so it falls back to a generic globe.
const BRAND_ICONS: Partial<Record<SocialNetwork, SimpleIcon>> = {
  instagram: siInstagram,
  facebook: siFacebook,
  tiktok: siTiktok,
  youtube: siYoutube,
  x: siX,
  yelp: siYelp,
  google: siGoogle,
};

export const SOCIAL_LABELS: Readonly<Record<SocialNetwork, string>> = {
  instagram: 'Instagram',
  facebook: 'Facebook',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  x: 'X',
  linkedin: 'LinkedIn',
  yelp: 'Yelp',
  google: 'Google',
};

/** Decorative brand icon; the surrounding link carries the accessible name. */
export function SocialIcon({
  network,
  className,
  sourceStamp,
}: {
  network: SocialNetwork;
  className?: string;
  /** The code-site preview's source stamp (edit mode). */
  sourceStamp?: string;
}) {
  const icon = BRAND_ICONS[network];
  if (!icon) {
    return (
      <Globe
        aria-hidden="true"
        focusable="false"
        className={cx('icon', className)}
        data-orngpages-src={sourceStamp}
      />
    );
  }
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cx('icon', className)}
      data-orngpages-src={sourceStamp}
    >
      <path d={icon.path} />
    </svg>
  );
}
