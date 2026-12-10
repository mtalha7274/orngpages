import type { ProjectStatus } from '@repo/shared';

/**
 * A site host's address. Sites are served on the dashboard's scheme: `https:` on a real domain, `http:` on a
 * self-hosted trial on this computer (`*.localhost`, no certificates) and in development.
 */
export function siteOrigin(host: string, core: { APP_URL: string }): string {
  return `${new URL(core.APP_URL).protocol}//${host}`;
}

/** Where a published site is actually served (custom domain once connected, `{slug}.ROOT_DOMAIN` otherwise). */
export function computeLiveUrl(
  project: { status: ProjectStatus; slug: string; customDomain: string | null },
  core: { ROOT_DOMAIN: string; APP_URL: string },
): string | null {
  return project.status === 'PUBLISHED'
    ? siteOrigin(project.customDomain ?? `${project.slug}.${core.ROOT_DOMAIN}`, core)
    : null;
}
