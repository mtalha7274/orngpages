import type { Project } from '@repo/shared';
import type { StatusTone } from '@/components/common/StatusPill';

export type SiteStatus = 'draft' | 'live' | 'live-unpublished' | 'offline';

/** A site's state for lists and the switcher: live (maybe with unpublished changes), taken offline, or a draft. */
export function siteStatus(project: Project): SiteStatus {
  if (project.status === 'PUBLISHED') {
    return project.liveContentVersion !== null &&
      project.contentVersion > project.liveContentVersion
      ? 'live-unpublished'
      : 'live';
  }
  return project.status === 'UNPUBLISHED' ? 'offline' : 'draft';
}

export const SITE_STATUS_LABEL: Record<SiteStatus, string> = {
  draft: 'Draft',
  live: 'Live',
  'live-unpublished': 'Live · changes to publish',
  offline: 'Offline',
};

export const SITE_STATUS_TONE: Record<SiteStatus, StatusTone> = {
  draft: 'neutral',
  live: 'success',
  'live-unpublished': 'info',
  offline: 'warning',
};

/** "2h ago", "3 days ago": how long since a site was edited. */
export function editedAgo(iso: string, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (minutes < 1) {
    return 'just now';
  }
  if (minutes < 60) {
    return `${minutes} min ago`;
  }
  const hours = Math.round(minutes / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  const days = Math.round(hours / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
