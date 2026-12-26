import { createHash } from 'node:crypto';
import {
  GitHubPushError,
  isBranchRule,
  isSecretBlocked,
  isStatus,
  responseMessage,
} from './errors';

/**
 * CODE-EXPORT-PLAN CE5.4: one push of an exported project into a repo, through the Git Data API. Only paths
 * we own change: every exported file, and `sha: null` for paths our last push wrote that are gone. Everything else in
 * the repo (the owner's workflows, `CNAME`, `netlify.toml`) is kept through `base_tree`, and nothing under `.github/`
 * is ever written. The ref moves without force; if the branch moved meanwhile, the caller pulls that work in first.
 */

/** The one Octokit method the push uses (`octokit.request`), so tests can stand in a fake GitHub. */
export type GitHubRequest = (
  route: string,
  params?: Record<string, unknown>,
) => Promise<{ status: number; data: unknown }>;

export type ExportFiles = ReadonlyMap<string, string | Uint8Array>;

export interface PushInput {
  request: GitHubRequest;
  owner: string;
  repo: string;
  branch: string;
  files: ExportFiles;
  /** Paths the previous push wrote (`last_pushed_paths`). */
  lastPushedPaths: readonly string[];
  message: string;
  /** GC11.1: the branch's commit this push was worked out on (null: no branch yet); another one: `HeadMovedError`. */
  expectedHead?: string | null;
  /** GC11.4: paths the repo already holds that the files point at: never written, never deleted. */
  keep?: readonly string[];
  /** GC11.1: our commit exists and the branch is about to move to it. `first`: an empty repo's first commit, already on
   * the branch, with one file only. */
  onCommit?: (commitSha: string, paths: string[], first: boolean) => Promise<void>;
}

/** GC11.1: someone else's commit reached the branch first. It's pulled in before we push, never written over. */
export class HeadMovedError extends Error {
  constructor() {
    super('the branch moved');
    this.name = 'HeadMovedError';
  }
}

export interface PushResult {
  /** `unchanged`: the repo already holds exactly these files; no commit was made. */
  kind: 'pushed' | 'unchanged';
  commitSha: string | null;
  /** What we own in the repo now (the next push's `lastPushedPaths`). */
  paths: string[];
}

/** GitHub refuses files over 100 MB. */
export const MAX_FILE_BYTES = 100 * 1024 * 1024;
/** Text up to this size goes inline in the one tree request; larger files and images are uploaded as blobs. */
const INLINE_MAX_BYTES = 512 * 1024;
const FILE_MODE = '100644';

interface TreeEntryInput {
  path: string;
  mode: string;
  type: 'blob';
  sha?: string | null;
  content?: string;
}

export interface Head {
  commitSha: string;
  treeSha: string;
}

/** Never written or deleted by us: the owner's workflows and repo settings live here. */
export function isOwnedPath(path: string): boolean {
  return path !== '.github' && !path.startsWith('.github/') && !path.startsWith('/');
}

/** Git's blob id: SHA-1 of `blob <size>\0<bytes>`, so unchanged files and known images are never sent again. */
export function gitBlobSha(bytes: Uint8Array): string {
  return createHash('sha1').update(`blob ${bytes.byteLength}\0`).update(bytes).digest('hex');
}

function toBytes(content: string | Uint8Array): Uint8Array {
  return typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
}

export async function pushTree(input: PushInput, started = false): Promise<PushResult> {
  const { request, owner, repo, branch } = input;
  const files = [...input.files].filter(([path]) => isOwnedPath(path));
  const paths = files.map(([path]) => path).toSorted();
  if (files.length === 0) {
    throw new GitHubPushError('unavailable', 'The export had no files.');
  }

  const head = await readHead(request, owner, repo, branch);
  if (head === 'empty') {
    // GitHub hasn't caught up with the first commit yet; the caller looks again.
    if (started) throw new HeadMovedError();
    const first = await startEmptyRepo(input, files);
    await input.onCommit?.(first, paths, true);
    return pushTree({ ...input, expectedHead: first }, true);
  }
  if (input.expectedHead !== undefined && (head?.commitSha ?? null) !== input.expectedHead) {
    throw new HeadMovedError();
  }

  const base = head ? await readTree(request, owner, repo, head.treeSha) : null;
  const knownBlobs = new Set(base ? [...base.values()] : []);
  const entries: TreeEntryInput[] = [];
  for (const [path, content] of files) {
    const bytes = toBytes(content);
    if (bytes.byteLength > MAX_FILE_BYTES) {
      throw new GitHubPushError('too_large', `${path} is over GitHub's 100 MB limit.`);
    }
    const sha = gitBlobSha(bytes);
    if (base?.get(path) === sha) {
      continue;
    }
    if (typeof content === 'string' && bytes.byteLength <= INLINE_MAX_BYTES) {
      entries.push({ path, mode: FILE_MODE, type: 'blob', content });
    } else if (knownBlobs.has(sha)) {
      entries.push({ path, mode: FILE_MODE, type: 'blob', sha });
    } else {
      // eslint-disable-next-line no-await-in-loop -- one blob at a time keeps under GitHub's content-creation limits
      const uploaded = await request('POST /repos/{owner}/{repo}/git/blobs', {
        owner,
        repo,
        content: Buffer.from(bytes).toString('base64'),
        encoding: 'base64',
      }).catch(secretBlocked([path]));
      const uploadedSha = (uploaded.data as { sha: string }).sha;
      knownBlobs.add(uploadedSha);
      entries.push({ path, mode: FILE_MODE, type: 'blob', sha: uploadedSha });
    }
  }
  const current = new Set([...paths, ...(input.keep ?? [])]);
  for (const path of input.lastPushedPaths) {
    // Only what our last push wrote, still in the repo, and outside `.github/`.
    if (!current.has(path) && isOwnedPath(path) && base?.has(path)) {
      entries.push({ path, mode: FILE_MODE, type: 'blob', sha: null });
    }
  }

  if (head && entries.length === 0) {
    return { kind: 'unchanged', commitSha: head.commitSha, paths };
  }

  const tree = await request('POST /repos/{owner}/{repo}/git/trees', {
    owner,
    repo,
    ...(head ? { base_tree: head.treeSha } : {}),
    tree: entries,
  }).catch(
    secretBlocked(entries.filter((entry) => entry.content !== undefined).map((e) => e.path)),
  );
  const treeSha = (tree.data as { sha: string }).sha;
  if (head && treeSha === head.treeSha) {
    return { kind: 'unchanged', commitSha: head.commitSha, paths };
  }
  const commit = await request('POST /repos/{owner}/{repo}/git/commits', {
    owner,
    repo,
    message: input.message,
    tree: treeSha,
    parents: head ? [head.commitSha] : [],
  });
  const commitSha = (commit.data as { sha: string }).sha;
  await input.onCommit?.(commitSha, paths, false);

  try {
    if (head) {
      await request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
        owner,
        repo,
        ref: `heads/${branch}`,
        sha: commitSha,
        force: false,
      });
    } else {
      // A repo with commits but without this branch: the branch starts here.
      await request('POST /repos/{owner}/{repo}/git/refs', {
        owner,
        repo,
        ref: `refs/heads/${branch}`,
        sha: commitSha,
      });
    }
  } catch (error) {
    if (isProtectedBranch(error)) {
      throw new GitHubPushError('branch_protected', responseMessage(error));
    }
    // 422 "Update is not a fast forward": someone pushed meanwhile.
    if (isStatus(error, 422)) throw new HeadMovedError();
    throw error;
  }
  return { kind: 'pushed', commitSha, paths };
}

function isProtectedBranch(error: unknown): boolean {
  return (
    (isStatus(error, 422) || isStatus(error, 403) || isStatus(error, 409)) &&
    !isSecretBlocked(error) &&
    (isBranchRule(error) || /pull request|status check/i.test(responseMessage(error)))
  );
}

/**
 * GITHUB-CONNECT-PLAN GC7.1: push protection answers 409 when content looks like a secret. Not retried. The file is
 * named when it's the only candidate, or when GitHub's message mentions it.
 */
function secretBlocked(candidates: string[]) {
  return (error: unknown): never => {
    if (!isSecretBlocked(error)) throw error;
    const message = responseMessage(error);
    const file =
      candidates.length === 1
        ? candidates[0]!
        : (candidates.find((path) => message.includes(path)) ?? null);
    throw new GitHubPushError('secret_blocked', message, file);
  };
}

/** The branch's commit and tree; `null` when the repo has commits but not this branch; `empty` for an empty repo. */
export async function readHead(
  request: GitHubRequest,
  owner: string,
  repo: string,
  branch: string,
): Promise<Head | null | 'empty'> {
  let commitSha: string;
  try {
    const ref = await request('GET /repos/{owner}/{repo}/git/ref/{ref}', {
      owner,
      repo,
      ref: `heads/${branch}`,
    });
    commitSha = (ref.data as { object: { sha: string } }).object.sha;
  } catch (error) {
    // 409 "Git Repository is empty".
    if (isStatus(error, 409)) return 'empty';
    if (isStatus(error, 404)) {
      // No such branch, or no such repo: the repo's own answer tells them apart.
      await request('GET /repos/{owner}/{repo}', { owner, repo });
      return null;
    }
    throw error;
  }
  const commit = await request('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
    owner,
    repo,
    commit_sha: commitSha,
  });
  return { commitSha, treeSha: (commit.data as { tree: { sha: string } }).tree.sha };
}

/** Path → blob SHA of every file in the tree; `null` when GitHub truncated it (then every file is sent). */
async function readTree(
  request: GitHubRequest,
  owner: string,
  repo: string,
  treeSha: string,
): Promise<Map<string, string> | null> {
  const response = await request('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', {
    owner,
    repo,
    tree_sha: treeSha,
    recursive: '1',
  });
  const data = response.data as {
    truncated?: boolean;
    tree: { path: string; type: string; sha: string }[];
  };
  if (data.truncated) return null;
  return new Map(
    data.tree.filter((entry) => entry.type === 'blob').map((entry) => [entry.path, entry.sha]),
  );
}

/**
 * The Git Data API can't write to a repo without commits, so the first file goes through the contents API, which
 * creates the branch. The rest follows as a normal push.
 */
async function startEmptyRepo(
  input: PushInput,
  files: [string, string | Uint8Array][],
): Promise<string> {
  const [path, content] =
    files.find(([candidate]) => candidate === 'README.md') ??
    files.toSorted(([a], [b]) => a.localeCompare(b))[0]!;
  const { data } = await input
    .request('PUT /repos/{owner}/{repo}/contents/{path}', {
      owner: input.owner,
      repo: input.repo,
      path,
      branch: input.branch,
      message: input.message,
      content: Buffer.from(toBytes(content)).toString('base64'),
    })
    .catch(secretBlocked([path]));
  return (data as { commit: { sha: string } }).commit.sha;
}
