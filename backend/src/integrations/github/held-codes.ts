import type { GitHubLinkErrorCode, ProjectGitHubLinkEntity } from '../../database/entities';

/** Waiting for the owner's answer (CE1.19, GC10.5 to GC10.7): looked at again on every save, commit and Sync now. */
export const HELD_CODES: readonly GitHubLinkErrorCode[] = [
  'public_secret',
  'conflict',
  'pull_blocked',
  'access_confirm',
];

export function isHeld(link: Pick<ProjectGitHubLinkEntity, 'status' | 'errorCode'>): boolean {
  return link.status === 'error' && link.errorCode !== null && HELD_CODES.includes(link.errorCode);
}
