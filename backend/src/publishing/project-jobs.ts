/** `publishing` queue jobs for a site's lifecycle (MULTI-PROJECT M1.3, M1.5). */
export const PROJECT_THUMBNAIL_JOB = 'project-thumbnail';
export const PROJECT_PURGE_JOB = 'project-purge-sweep';
/** DATA-DELETION-PLAN X1: deletes the stored files of sites whose rows are gone (site purge, account deletion). */
export const PROJECT_STORAGE_PURGE_JOB = 'project-storage-purge';

/** ANALYTICS-SEO-PLAN AS1.1: re-render the live site because its address changed (`DeploymentsService.rerenderLive`). */
export const SITE_RERENDER_JOB = 'site-rerender';
/** AS1.1.4: nightly, a re-render for every live site whose pages name another address. */
export const SITE_ADDRESS_SWEEP_JOB = 'site-address-sweep';

/** Queued wherever a site's address changes (domain connected or removed, a new slug). One pending job per site.
 * Behind publishes in the queue (`priority`), and the sweep's behind those. */
export async function queueSiteRerender(
  queue: { add: (name: string, data: unknown, opts: Record<string, unknown>) => Promise<unknown> },
  projectId: string,
  /** `force`: re-render even when nothing it tracks changed (an owner's redirect, AS1.7.6). */
  options: { sweep?: boolean; followup?: boolean; force?: boolean } = {},
): Promise<void> {
  await queue.add(
    SITE_RERENDER_JOB,
    { projectId, force: options.force },
    {
      jobId: `site-rerender-${projectId}${options.followup ? '-followup' : ''}`,
      delay: options.followup ? 10_000 : 0,
      priority: options.sweep ? 20 : 5,
      attempts: 3,
      backoff: { type: 'exponential', delay: 30_000 },
      removeOnComplete: true,
      removeOnFail: true,
    },
  );
}
