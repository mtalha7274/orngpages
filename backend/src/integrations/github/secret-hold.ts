import { createHash } from 'node:crypto';
import { secretMatches } from '@repo/shared/app';
import type { GitHubSecretHold } from '../../database/entities';
import type { ExportFiles } from './push';

/** Files named on the card; the hash still covers every finding. */
const MAX_FILES_NAMED = 20;

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/**
 * CODE-EXPORT-PLAN CE1.19: what a push to a public repo must wait for: files that look like they contain a secret key
 * the owner hasn't allowed there. Every text file of the export is read, not only the changed ones, so a private repo
 * made public is covered too. Values are kept only as hashes (salted with the project), and `key` stands for exactly
 * these findings: a yes to one key says nothing about the next.
 */
export function publicSecretHold(
  projectId: string,
  files: ExportFiles,
  confirmed: readonly string[],
): GitHubSecretHold | null {
  const allowed = new Set(confirmed);
  const findings = new Set<string>();
  const paths: string[] = [];
  for (const [path, content] of files) {
    if (typeof content !== 'string') continue;
    const found = secretMatches(content)
      .map((value) => sha256(`${projectId}\n${value}`))
      .filter((hash) => !allowed.has(hash));
    if (!found.length) continue;
    paths.push(path);
    for (const hash of found) findings.add(hash);
  }
  if (!findings.size) return null;
  const sorted = [...findings].toSorted();
  return {
    kind: 'public_secret',
    key: sha256(sorted.join('\n')),
    files: paths.toSorted().slice(0, MAX_FILES_NAMED),
    findings: sorted,
  };
}

/** "src/a.ts", "src/a.ts and src/b.ts", "src/a.ts and 3 more". */
export function namedFiles(files: readonly string[]): string {
  if (files.length <= 2) return files.join(' and ');
  return `${files[0]} and ${files.length - 1} more files`;
}
