import type { Project } from '@repo/shared';
import { FREE_LIVE_SITES } from '@repo/shared/plans';
import { useQuery } from '@tanstack/react-query';
import { useEntitlement } from '@/edition/registry';
import { projectsQuery } from '@/features/projects/api';

/**
 * OFFER-PLAN OF1.10: whether this project can go live without choosing a plan first: the account has one, the project
 * is already live, or Free's one live project isn't used yet.
 */
export function useCanGoLive(project: Pick<Project, 'id' | 'status'>): boolean {
  const { entitled } = useEntitlement();
  const covered = entitled || project.status === 'PUBLISHED';
  const projects = useQuery({ ...projectsQuery(), enabled: !covered });
  if (covered) return true;
  const otherLive = (projects.data ?? []).filter(
    (other) => other.status === 'PUBLISHED' && other.id !== project.id,
  ).length;
  return otherLive < FREE_LIVE_SITES;
}
