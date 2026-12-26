import { MAX_FILE_BYTES } from '@repo/shared';
import { MAX_UPLOAD_BYTES } from '@repo/shared/assets';
import { repoPathKind } from './repo-paths';

/**
 * GC10.2: the three-way comparison, by content id only, before anything is downloaded. `base`: the last commit both
 * sides agreed on; `theirs`: the branch now; `ours`: the project's export now. A file only one side changed is that
 * side's; one both changed is merged or asked about.
 */

export interface RepoEntry {
  sha: string;
  size: number;
  /** Git's file mode: `120000` is a symlink, `160000` a submodule. */
  mode: string;
}

export type ConflictChange = 'both' | 'deleted_on_github' | 'deleted_here';

export interface PullConflict {
  path: string;
  change: ConflictChange;
  ours: string | null;
  theirs: string | null;
}

export interface IgnoredPath {
  path: string;
  reason: string;
}

export type SideChoice = 'github' | 'ours';

export interface PullPlan {
  /** Theirs as it is; `sha: null` deletes the file. */
  take: { path: string; sha: string | null }[];
  /** Text on both sides that changed on both: merged by lines. */
  merge: { path: string; base: string; ours: string; theirs: string }[];
  conflicts: PullConflict[];
  images: { path: string; sha: string }[];
  ignored: IgnoredPath[];
  /** A file of the project's that can't be read in: taking nothing is safer than writing over it with our next push. */
  blocked: IgnoredPath | null;
}

export interface PlanInput {
  /** Path → sha; empty when nothing is known about the last agreement. */
  base: ReadonlyMap<string, string>;
  /** False when `base` isn't a commit of the repo, so differences in files we write ourselves mean nothing. */
  baseIsCommit: boolean;
  theirs: ReadonlyMap<string, RepoEntry>;
  ours: ReadonlyMap<string, string>;
  supabase: boolean;
  /** The owner's answers to conflicts they were shown. */
  choices: ReadonlyMap<string, SideChoice>;
}

const REGULAR = new Set(['100644', '100755', '100664']);

/** Why an entry can't be read as a file of this kind, from what the tree says about it. */
function unreadable(entry: RepoEntry, limit: number): string | null {
  if (entry.mode === '160000') return "submodules can't come in";
  if (!REGULAR.has(entry.mode)) return "links to other files can't come in";
  if (entry.size > limit) return `it's larger than ${formatLimit(limit)}`;
  return null;
}

function formatLimit(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${Math.round(bytes / 1024 / 1024)} MB` : `${bytes / 1000} KB`;
}

/** The app's rules and data files are never pieced together from two versions: the owner picks one. */
const mergeable = (path: string) => !path.startsWith('app/');

export function planPull(input: PlanInput): PullPlan {
  const { base, theirs, ours, choices } = input;
  const plan: PullPlan = {
    take: [],
    merge: [],
    conflicts: [],
    images: [],
    ignored: [],
    blocked: null,
  };
  for (const path of [...new Set([...base.keys(), ...theirs.keys()])].toSorted()) {
    const entry = theirs.get(path);
    const was = base.get(path) ?? null;
    const now = entry?.sha ?? null;
    if (now === was) continue;
    const kind = repoPathKind(path, input.supabase);
    if (kind.kind === 'other') continue;
    if (kind.kind === 'ignored') {
      // Without a commit to compare with, a file we write ourselves may just be from another version of our export.
      if (input.baseIsCommit || !ours.has(path)) plan.ignored.push({ path, reason: kind.reason });
      continue;
    }
    const mine = ours.get(path) ?? null;
    if (now === mine) continue;
    const problem = entry
      ? unreadable(entry, kind.kind === 'image' ? MAX_UPLOAD_BYTES : MAX_FILE_BYTES)
      : null;
    if (problem) {
      if (mine === null) plan.ignored.push({ path, reason: problem });
      else plan.blocked ??= { path, reason: problem };
      continue;
    }
    if (kind.kind === 'image') {
      // A photo that went away on GitHub stays while the code still shows it; the next push puts it back.
      if (now !== null) plan.images.push({ path, sha: now });
      continue;
    }
    if (mine === was) {
      plan.take.push({ path, sha: now });
      continue;
    }
    const choice = choices.get(path);
    if (choice === 'ours') continue;
    if (choice === 'github') plan.take.push({ path, sha: now });
    else if (was !== null && mine !== null && now !== null && mergeable(path)) {
      plan.merge.push({ path, base: was, ours: mine, theirs: now });
    } else {
      plan.conflicts.push({
        path,
        change: now === null ? 'deleted_on_github' : mine === null ? 'deleted_here' : 'both',
        ours: mine,
        theirs: now,
      });
    }
  }
  return plan;
}
