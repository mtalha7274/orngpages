import type { ProjectStatus } from '@repo/shared';

/** Where a published site is actually served (custom domain once connected, `{slug}.ROOT_DOMAIN` otherwise). */
export function computeLiveUrl(
  project: { status: ProjectStatus; slug: string; customDomain: string | null },
  rootDomain: string,
): string | null {
  return project.status === 'PUBLISHED'
    ? `https://${project.customDomain ?? `${project.slug}.${rootDomain}`}`
    : null;
}
