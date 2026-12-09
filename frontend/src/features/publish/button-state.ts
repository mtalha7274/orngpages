import type { Project } from '@repo/shared';

export type PublishButtonState = 'publish' | 'update' | 'up-to-date' | 'publishing';

/** One word for the owner whatever the state: an update is a publish too; with nothing new it's just disabled. */
export const PUBLISH_BUTTON_LABEL: Record<PublishButtonState, string> = {
  publish: 'Publish',
  update: 'Publish',
  'up-to-date': 'Publish',
  publishing: 'Publishing…',
};

/** Publish button state machine (F9.1.1): never published / offline → publish, behind → update (both enabled),
 * caught up → disabled. */
export function publishButtonState(
  project: Pick<Project, 'status' | 'contentVersion' | 'liveContentVersion'>,
  deploymentInProgress: boolean,
): PublishButtonState {
  if (deploymentInProgress) {
    return 'publishing';
  }
  if (project.status === 'UNPUBLISHED' || project.liveContentVersion === null) {
    return 'publish';
  }
  return project.contentVersion > project.liveContentVersion ? 'update' : 'up-to-date';
}

/** Changes since the last publish, for the button's dot + tooltip (F9.1.2). */
export function changesSincePublish(
  project: Pick<Project, 'contentVersion' | 'liveContentVersion'>,
): number {
  if (project.liveContentVersion === null) {
    return 0;
  }
  return Math.max(0, project.contentVersion - project.liveContentVersion);
}
