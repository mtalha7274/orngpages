import { slugify } from '@repo/shared';
import type { Repository } from 'typeorm';
import type { ProjectEntity } from '../database/entities';
import { DEFAULT_PROJECT_NAME } from './project-name';
import type { SlugService } from './slug.service';

/** An address nobody chose: a new project's `untitled-project` (`-2`, …) or `site-1a2b3c`. */
const PLACEHOLDER_SLUG = /^(?:untitled-project|site-[0-9a-f]{6})(?:-\d+)?$/;

export function isPlaceholderSlug(slug: string): boolean {
  return PLACEHOLDER_SLUG.test(slug);
}

/**
 * OS5 (2026-12-10): a project that was never published and still has a placeholder address takes its address from
 * its first real name (the owner's, the intake's or site.json's), so its terminal folder and links read like it.
 * Once published, or once it has a chosen address, the address stays (people may have it). Returns the new address,
 * or null when nothing changed.
 */
export async function followName(
  projects: Repository<ProjectEntity>,
  slugs: Pick<SlugService, 'generateUnique'>,
  projectId: string,
): Promise<string | null> {
  const project = await projects.findOne({
    where: { id: projectId },
    select: { id: true, slug: true, name: true, publishedAt: true, customDomain: true },
  });
  if (!project || project.publishedAt || project.customDomain || !isPlaceholderSlug(project.slug)) {
    return null;
  }
  const named = slugify(project.name);
  if (!named || named === slugify(DEFAULT_PROJECT_NAME)) return null;
  const slug = await slugs.generateUnique(project.name, project.id);
  if (slug === project.slug || isPlaceholderSlug(slug)) return null;
  try {
    // Only if nothing else changed it meanwhile.
    const result = await projects.update({ id: project.id, slug: project.slug }, { slug });
    return (result.affected ?? 0) > 0 ? slug : null;
  } catch (error) {
    // Taken at the same moment by another project: the next change tries again.
    if ((error as { code?: string }).code === '23505') return null;
    throw error;
  }
}
