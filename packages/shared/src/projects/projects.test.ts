import { describe, expect, it } from 'vitest';
import { ProjectSchema } from './index';

const project = {
  id: 'p1',
  name: 'Crystal Clear Pools',
  slug: 'crystal-clear-pools',
  businessType: 'pool-spa',
  status: 'DRAFT',
  intakeCompletedAt: null,
  contentVersion: 0,
  liveContentVersion: null,
  liveUrl: null,
  customDomain: null,
  publishedAt: null,
  createdAt: '2026-09-13T10:00:00.000Z',
  updatedAt: '2026-09-13T10:00:00.000Z',
};

describe('ProjectSchema', () => {
  it('accepts a fresh draft project', () => {
    expect(ProjectSchema.safeParse(project).success).toBe(true);
  });

  it('rejects unknown statuses', () => {
    expect(ProjectSchema.safeParse({ ...project, status: 'ARCHIVED' }).success).toBe(false);
  });
});
