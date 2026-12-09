import { describe, expect, it } from 'vitest';
import { buildProject } from '@/test/fixtures';
import { resolveHomePath } from './home-redirect';

describe('resolveHomePath', () => {
  it('opens the projects page when there are no projects', () => {
    expect(resolveHomePath([])).toBe('/projects');
  });

  it('resumes the new-site chat when the AI has not started building', () => {
    expect(resolveHomePath([buildProject({ intakeCompletedAt: null })])).toBe(
      '/projects/project-1/start',
    );
  });

  it('opens the builder for the most recently updated project', () => {
    const older = buildProject({ id: 'old', updatedAt: '2026-09-01T00:00:00.000Z' });
    const newer = buildProject({ id: 'new', updatedAt: '2026-09-12T00:00:00.000Z' });
    expect(resolveHomePath([older, newer])).toBe('/projects/new');
  });
});
