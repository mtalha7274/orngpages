import { describe, expect, it } from 'vitest';
import type { ProjectEntity } from '../database/entities';
import { missingOwnerFacts } from './project-mapper';

const project = (overrides: Partial<ProjectEntity>) =>
  ({
    firstBuildCompletedAt: new Date(),
    siteSettings: { businessName: 'Nonna Rosa', socials: {} },
    intakeAnswers: {},
    ...overrides,
  }) as ProjectEntity;

// BUILDER-QUALITY-PLAN BQ5.3.
describe('missingOwnerFacts', () => {
  it('lists the facts a built site still lacks', () => {
    expect(missingOwnerFacts(project({}))).toEqual(['phone', 'hours', 'address']);
    expect(
      missingOwnerFacts(
        project({
          siteSettings: { businessName: 'Nonna Rosa', socials: {}, phone: '+1 718 555 0101' },
        }),
      ),
    ).toEqual(['hours', 'address']);
  });

  it('asks for nothing before the first build, or for an app', () => {
    expect(missingOwnerFacts(project({ firstBuildCompletedAt: null }))).toEqual([]);
    expect(
      missingOwnerFacts(
        project({
          intakeAnswers: {
            intent: {
              originalRequest: 'a book club app',
              requests: [],
              kind: 'app',
              requirements: [],
            },
          },
        }),
      ),
    ).toEqual([]);
  });
});
