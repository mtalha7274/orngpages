import type { UsageIndex } from './usage-index';

/** DYNAMIC-SITES-PLAN §20.5, DY2.9: files listed one per line in the context; the rest collapse to one line. */
export const RANKED_FILES_SHOWN = 15;

export interface RankInput {
  usage: UsageIndex;
  /** Files of the elements the owner pointed at. */
  pointedAt: readonly string[];
  /** The owner's message. */
  message: string;
  /** Files changed by the last few versions, newest first. */
  recent: readonly string[];
  /** Collection names in the schema. */
  collections: readonly string[];
}

function describe(path: string, usage: UsageIndex): string {
  const entry = usage[path];
  if (!entry) {
    return path;
  }
  const parts = [
    entry.collections.length > 0 ? `reads ${entry.collections.join(', ')}` : '',
    entry.kit.length > 0 ? `uses ${entry.kit.slice(0, 5).join(', ')}` : '',
    entry.importedBy.length > 0 ? `imported by ${entry.importedBy.length}` : '',
  ].filter(Boolean);
  return parts.length > 0 ? `${path} (${parts.join('; ')})` : path;
}

/**
 * The files most likely to matter for this message, best first: what the owner pointed at, files named in the
 * message, files reading collections named in it, recently changed files, then the most imported. Aider's repo map,
 * small.
 */
export function rankedFiles(input: RankInput): string[] {
  const ranked = rankPaths(input);
  const shown = ranked
    .slice(0, RANKED_FILES_SHOWN)
    .map((path) => `- ${describe(path, input.usage)}`);
  const rest = ranked.length - shown.length;
  return rest > 0 ? [...shown, `- ${rest} more files: use search_files or find_usages`] : shown;
}

/** BUILDER-QUALITY-PLAN BQ2.1: the same order as plain paths, best first (CSS left out). */
export function rankPaths(input: RankInput): string[] {
  const paths = Object.keys(input.usage);
  const message = input.message.toLowerCase();
  const scores = new Map<string, number>();
  const bump = (path: string, score: number) => scores.set(path, (scores.get(path) ?? 0) + score);
  for (const path of input.pointedAt) {
    bump(path, 100);
  }
  for (const path of paths) {
    // `ProductCard.tsx` matches "product card" and "productcard"; longer names are more specific, so score more.
    const words = path
      .split('/')
      .at(-1)!
      .replace(/\.[^.]+$/, '')
      .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replaceAll(/[-_]/g, ' ')
      .toLowerCase();
    if (
      words.length > 2 &&
      (message.includes(words) || message.includes(words.replaceAll(' ', '')))
    ) {
      bump(path, 50 + 5 * words.split(' ').length);
    }
    const entry = input.usage[path]!;
    for (const collection of entry.collections) {
      const singular = collection.replace(/ies$/, 'y').replace(/s$/, '');
      if (message.includes(collection) || message.includes(singular)) {
        bump(path, 30);
      }
    }
    bump(path, Math.min(entry.importedBy.length, 10));
  }
  input.recent.forEach((path, index) => bump(path, Math.max(20 - index * 2, 5)));
  return paths
    .filter((path) => !path.endsWith('.css'))
    .toSorted((a, b) => (scores.get(b) ?? 0) - (scores.get(a) ?? 0) || a.localeCompare(b));
}
