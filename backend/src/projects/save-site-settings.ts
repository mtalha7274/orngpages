import type { SiteSettings } from '@repo/shared';
import type { EntityManager } from 'typeorm';
import type { ProjectEntity } from '../database/entities';

/**
 * The business's saved details, patched: only the fields given change, socials merge. Shared by the AI's
 * `update_site_settings` and the chat's details form (APP-INTENT-PLAN AD10). Call inside a transaction with the
 * project locked.
 */
export async function saveSiteSettings(
  manager: EntityManager,
  project: ProjectEntity,
  patch: Partial<SiteSettings>,
): Promise<ProjectEntity> {
  const current = project.siteSettings;
  project.siteSettings = {
    ...current,
    ...patch,
    socials: patch.socials ? { ...current.socials, ...patch.socials } : current.socials,
  };
  return manager.save(project);
}
