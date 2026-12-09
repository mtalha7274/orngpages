import type { Project } from '@repo/shared';
import type { StatusTone } from '@/components/common/StatusPill';

export type BuilderStatus = 'draft' | 'live' | 'live-unpublished';

/** Draft / Live / Live · Unpublished changes, from `contentVersion` vs `liveContentVersion` (F6.2.2). */
export function builderStatus(project: Project): BuilderStatus {
  if (project.liveContentVersion === null) {
    return 'draft';
  }
  return project.contentVersion > project.liveContentVersion ? 'live-unpublished' : 'live';
}

export const BUILDER_STATUS_LABEL: Record<BuilderStatus, string> = {
  draft: 'Draft',
  live: 'Live',
  'live-unpublished': 'Live · Unpublished changes',
};

export const BUILDER_STATUS_TONE: Record<BuilderStatus, StatusTone> = {
  draft: 'neutral',
  live: 'success',
  'live-unpublished': 'info',
};
