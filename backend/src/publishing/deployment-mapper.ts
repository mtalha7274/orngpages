import type { Deployment, DeploymentStatus as ApiDeploymentStatus } from '@repo/shared/publish';
import type { AppConfigService } from '../config/app-config.service';
import type {
  DeploymentEntity,
  DeploymentStatus as DbDeploymentStatus,
} from '../database/entities';
import type { ProjectEntity } from '../database/entities';
import { siteOrigin } from '../projects/live-url';

/**
 * The frontend never sees `SUPERSEDED` (F9.4's versions list distinguishes "current" purely by list
 * position — `frontend/src/routes/projects/versions.tsx`): a past, successful deployment reports `LIVE`
 * forever. `QUEUED` reads as `PREPARING`, matching `DeploymentStatusSchema`.
 */
function toApiStatus(status: DbDeploymentStatus): ApiDeploymentStatus {
  switch (status) {
    case 'QUEUED':
      return 'PREPARING';
    case 'SUPERSEDED':
      return 'LIVE';
    default:
      return status;
  }
}

export function toDeploymentResponse(
  deployment: DeploymentEntity,
  project: Pick<ProjectEntity, 'slug' | 'customDomain'>,
  config: AppConfigService,
): Deployment {
  const core = config.get('core');
  const isLive = deployment.status === 'LIVE' || deployment.status === 'SUPERSEDED';
  const url = isLive
    ? siteOrigin(project.customDomain ?? `${project.slug}.${core.ROOT_DOMAIN}`, core)
    : null;

  return {
    id: deployment.id,
    projectId: deployment.projectId,
    status: toApiStatus(deployment.status),
    url,
    createdAt: deployment.createdAt.toISOString(),
    publishedBy: deployment.triggeredBy === 'AI' ? 'AI' : 'OWNER',
    changeSummaries: deployment.changeSummaries,
    isRollback: deployment.isRollback,
    restorable: deployment.restorable,
    error: deployment.error,
  };
}
