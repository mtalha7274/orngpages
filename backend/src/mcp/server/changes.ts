import type { CodeVersionEntity } from '../../database/entities';

/** One saved change as outside apps see it: for `get_project`'s recent changes and `undo`'s answer (MC11.1, MC11.5). */
export interface McpChange {
  versionId: string;
  summary: string;
  /** `owner`, `builder`, the outside app's name, or `undo`, `template`, `platform`, `import`. */
  by: string;
  at: string;
  files: string[];
  undone: boolean;
}

/** Who made a change, in the words an outside app can repeat to the owner. */
export function changeAuthor(
  version: Pick<CodeVersionEntity, 'source' | 'externalClient'>,
): string {
  switch (version.source) {
    case 'OWNER':
      return 'owner';
    case 'AI':
      return 'builder';
    case 'EXTERNAL':
      return version.externalClient ?? 'an outside app';
    case 'REVERT':
      return 'undo';
    case 'TEMPLATE':
      return 'template';
    case 'IMPORT':
      return 'import';
    default:
      return 'platform';
  }
}

export function toMcpChange(version: CodeVersionEntity): McpChange {
  return {
    versionId: version.id,
    summary: version.summary,
    by: changeAuthor(version),
    at: version.createdAt.toISOString(),
    files: version.files.map((change) => change.path),
    undone: version.revertedAt !== null,
  };
}
