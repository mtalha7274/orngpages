import type { EntityManager } from 'typeorm';

const FINISHED = `status NOT IN ('QUEUED', 'RUNNING', 'AWAITING_APPROVAL')`;

export interface FirstSiteState {
  /** The preview shows the site: a build saved (and its run is over), so there's something real to show. */
  ready: boolean;
  /** A first build ran to its end and nothing of it saved: the canvas stays, with Continue. */
  stopped: boolean;
}

/**
 * PROTOTYPE-QUALITY-PLAN PQ3, BUILDER-ENHANCEMENTS J10: whether the preview may show the site. It used to turn on once
 * any build run ended, saved or not, so a first build whose every write was refused showed an empty Home page: white.
 * Now it waits for a saved build: the first build marked done, or code the AI saved in a run that has finished (a
 * build mid-run stays on the canvas until it ends, as before). Shared by the project response and the code download.
 */
export async function firstSiteState(
  manager: EntityManager,
  project: { id: string; firstBuildCompletedAt: Date | null },
): Promise<FirstSiteState> {
  if (project.firstBuildCompletedAt) {
    return { ready: true, stopped: false };
  }
  const [row] = await manager.query<{ saved: boolean; ended: boolean }[]>(
    `SELECT
       EXISTS (SELECT 1 FROM code_versions cv JOIN agent_runs r ON r.id = cv."runId"
                WHERE cv."projectId" = $1 AND cv.source = 'AI' AND r.${FINISHED}) AS saved,
       EXISTS (SELECT 1 FROM agent_runs
                WHERE "projectId" = $1 AND lane = 'build' AND ${FINISHED}
                  AND outcome IS DISTINCT FROM 'asked') AS ended`,
    [project.id],
  );
  const saved = Boolean(row?.saved);
  return { ready: saved, stopped: !saved && Boolean(row?.ended) };
}
