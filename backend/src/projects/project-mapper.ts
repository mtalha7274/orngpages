import { OWNER_FACTS, type OwnerFact, type Project } from '@repo/shared';
import { isEmptyDetail } from '@repo/shared/agent';
import { effectiveKind } from '@repo/shared/app';
import type { AppConfigService } from '../config/app-config.service';
import type { ProjectEntity } from '../database/entities';
import { terminalConfigured } from '../terminal/terminal-enabled';
import { computeLiveUrl } from './live-url';

export function toProjectResponse(
  project: ProjectEntity,
  liveContentVersion: number | null,
  config: AppConfigService,
): Project {
  return {
    id: project.id,
    name: project.name,
    slug: project.slug,
    businessType: project.businessType,
    intakeAnswers: project.intakeAnswers,
    status: project.status,
    intakeCompletedAt: project.intakeCompletedAt?.toISOString() ?? null,
    contentVersion: project.contentVersion,
    liveContentVersion,
    liveUrl: computeLiveUrl(project, config.get('core')),
    customDomain: project.customDomain,
    publishedAt: project.publishedAt?.toISOString() ?? null,
    createdAt: project.createdAt.toISOString(),
    updatedAt: project.updatedAt.toISOString(),
    thumbnailUrl: project.thumbnailUrl,
    themeColors: {
      primary: project.theme.colors.primary,
      background: project.theme.colors.background,
    },
    themePreset: project.theme.preset ?? null,
    capabilities: project.capabilities ?? [],
    missingFacts: missingOwnerFacts(project),
    codeView: config.get('core').CODE_EXPORT_ENABLED,
    // OPEN-SOURCE-PLAN OS5: the builder's Terminal tab (self-hosted, single owner, `TERMINAL_ENABLED`).
    ...(terminalConfigured(config) ? { terminal: true } : {}),
  };
}

/** BQ5.3: the owner facts a built website still lacks (asked for in the editor, never made up on the page). */
export function missingOwnerFacts(
  project: Pick<ProjectEntity, 'firstBuildCompletedAt' | 'siteSettings' | 'intakeAnswers'>,
): OwnerFact[] {
  if (!project.firstBuildCompletedAt || effectiveKind(project.intakeAnswers.intent) === 'app') {
    return [];
  }
  return OWNER_FACTS.filter((fact) => isEmptyDetail(project.siteSettings[fact]));
}
