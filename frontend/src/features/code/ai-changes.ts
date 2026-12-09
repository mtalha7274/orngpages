import type { CodeVersionDto } from '@repo/shared';

export interface LastAiRun {
  /** Files the run changed. */
  paths: Set<string>;
  /** The version just before the run (compare against it), or null when the run made the first version. */
  beforeVersionId: string | null;
}

/**
 * CE1.14: the latest AI run's versions. Versions carry no run id, so a run is the newest unreverted AI version and the
 * AI (or design pack, `MIGRATION`) versions right before it. Undone versions are skipped. Versions are newest first.
 */
export function lastAiRun(versions: readonly CodeVersionDto[]): LastAiRun | null {
  const live = versions.filter((version) => version.revertedAt === null);
  const start = live.findIndex((version) => version.source === 'AI');
  if (start === -1) {
    return null;
  }
  let end = start;
  while (end + 1 < live.length && ['AI', 'MIGRATION'].includes(live[end + 1]!.source)) {
    end += 1;
  }
  const paths = new Set(live.slice(start, end + 1).flatMap((version) => version.paths));
  return { paths, beforeVersionId: live[end + 1]?.id ?? null };
}

/** How many versions `GET …/code/versions` returns at most. */
export const VERSIONS_LISTED = 50;

/**
 * CE1.14: the version to compare against to see `versionId`'s change and everything after it: the one just before it,
 * null when there was nothing before (an empty file), undefined when the list doesn't reach back that far.
 */
export function versionBefore(
  versions: readonly CodeVersionDto[],
  versionId: string,
): string | null | undefined {
  const index = versions.findIndex((version) => version.id === versionId);
  if (index === -1) {
    return undefined;
  }
  const older = versions[index + 1];
  if (older) {
    return older.id;
  }
  return versions.length < VERSIONS_LISTED ? null : undefined;
}

/** CE1.14: the newest version (not undone) that changed this file, for "Show changes" on files the AI didn't touch. */
export function lastChangeTo(
  versions: readonly CodeVersionDto[],
  path: string,
): CodeVersionDto | null {
  return (
    versions.find((version) => version.revertedAt === null && version.paths.includes(path)) ?? null
  );
}
