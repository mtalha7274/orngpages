import { describe, expect, it } from 'vitest';
import type { Repository } from 'typeorm';
import type { ProjectEntity } from '../database/entities';
import { followName, isPlaceholderSlug } from './slug-follow';

const ID = '01a25eaa-4f5c-7a02-acc9-730c1a286381';

function world(project: Partial<ProjectEntity>) {
  const row = {
    id: ID,
    slug: 'untitled-project',
    name: 'Untitled project',
    publishedAt: null,
    customDomain: null,
    ...project,
  } as ProjectEntity;
  const projects = {
    findOne: () => Promise.resolve(row),
    update: (where: { slug: string }, values: { slug: string }) => {
      if (where.slug !== row.slug) return Promise.resolve({ affected: 0 });
      row.slug = values.slug;
      return Promise.resolve({ affected: 1 });
    },
  } as unknown as Repository<ProjectEntity>;
  const slugs = {
    generateUnique: (from: string) =>
      Promise.resolve(
        from
          .toLowerCase()
          .replaceAll(/[^a-z0-9]+/g, '-')
          .replaceAll(/^-|-$/g, ''),
      ),
  };
  return { row, follow: () => followName(projects, slugs, ID) };
}

describe('a new project’s address follows its name', () => {
  it('knows the placeholder addresses', () => {
    expect(isPlaceholderSlug('untitled-project')).toBe(true);
    expect(isPlaceholderSlug('untitled-project-3')).toBe(true);
    expect(isPlaceholderSlug('site-1a2b3c')).toBe(true);
    expect(isPlaceholderSlug('petal-field')).toBe(false);
    expect(isPlaceholderSlug('untitled-project-shop')).toBe(false);
  });

  it('takes the first real name', async () => {
    const { row, follow } = world({ name: 'Petal & Field' });
    expect(await follow()).toBe('petal-field');
    expect(row.slug).toBe('petal-field');
    // Chosen now: a later rename keeps it.
    row.name = 'Petal and Field Studio';
    expect(await follow()).toBeNull();
    expect(row.slug).toBe('petal-field');
  });

  it('waits while the name is still the default', async () => {
    const { follow } = world({});
    expect(await follow()).toBeNull();
  });

  it('never moves a published address', async () => {
    const { row, follow } = world({ name: 'Petal & Field', publishedAt: new Date() });
    expect(await follow()).toBeNull();
    expect(row.slug).toBe('untitled-project');
  });
});
