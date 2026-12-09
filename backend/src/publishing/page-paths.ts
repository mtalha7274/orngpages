import type { DeploymentEntity } from '../database/entities';

/** Every page path of a deployed site (from its `site.json`), so a multi-page site is purged from the CDN whole.
 * Falls back to `/` when the manifest is missing or unreadable. */
export function deploymentPagePaths(snapshot: DeploymentEntity['snapshot'] | undefined): string[] {
  try {
    const manifest = JSON.parse(snapshot?.code?.['site.json'] ?? '{}') as {
      pages?: { path: string }[];
    };
    const paths = (manifest.pages ?? []).map((page) => page.path);
    return paths.length > 0 ? paths : ['/'];
  } catch {
    return ['/'];
  }
}
