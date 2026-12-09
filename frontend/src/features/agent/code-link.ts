import type { AgentUIMessagePart } from '@repo/shared/agent';
import { type CodeVersionDto, isManagedPath } from '@repo/shared';

/** CE1.14: the change sets a reply's finished steps made, in order (a code edit's change set is its code version). */
export function changeSetIdsOf(parts: readonly AgentUIMessagePart[]): string[] {
  const ids: string[] = [];
  for (const part of parts) {
    if (
      part.type === 'data-step' &&
      part.data.status === 'done' &&
      part.data.changeSetId &&
      !part.data.undone &&
      !ids.includes(part.data.changeSetId)
    ) {
      ids.push(part.data.changeSetId);
    }
  }
  return ids;
}

/** CE1.14: the file "See the code" opens: the run's first changed source file (else its first file), or null when
 * its code versions changed nothing that's still there (undone, or not code). */
export function firstChangedFile(
  changeSetIds: readonly string[],
  versions: readonly CodeVersionDto[],
): string | null {
  const byId = new Map(versions.map((version) => [version.id, version]));
  const paths = changeSetIds.flatMap((id) => {
    const version = byId.get(id);
    return version && version.revertedAt === null ? version.paths : [];
  });
  return paths.find((path) => path.startsWith('src/') && !isManagedPath(path)) ?? paths[0] ?? null;
}

/** CE1.14: the Code view on that file, showing what the AI changed. */
export function codeChangesHref(projectId: string, path: string): string {
  return `/projects/${encodeURIComponent(projectId)}/code?file=${encodeURIComponent(path)}&changes=1`;
}
