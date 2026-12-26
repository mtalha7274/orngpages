import { createHash } from 'node:crypto';
import { type Mock, vi } from 'vitest';
import { gitBlobSha, type GitHubRequest } from './push';

/** An Octokit-style error (`status`, `response.data.message`). */
export class FakeRequestError extends Error {
  readonly response: { data: { message: string } };
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.response = { data: { message } };
  }
}

const hash = (text: string) => createHash('sha1').update(text).digest('hex');

/**
 * CE8.3, GC11: a tiny in-memory GitHub for the Git Data API routes the push and the pull use. It refuses a ref update that isn't a fast
 * forward (422), and the Git Data API on an empty repo (409), like GitHub.
 */
export class FakeGitHub {
  blobs = new Map<string, Uint8Array>();
  /** Paths that aren't regular files: `120000` a symlink, `160000` a submodule. */
  modes = new Map<string, string>();
  trees = new Map<string, Map<string, string>>();
  commits = new Map<
    string,
    { tree: string; parents: string[]; message: string; author?: string }
  >();
  refs = new Map<string, string>();
  calls: { route: string; params: Record<string, unknown> }[] = [];
  protectedBranches = new Set<string>();
  /** Runs once before the first ref update (e.g. someone else pushes meanwhile). */
  beforePatch: (() => void) | null = null;
  private counter = 0;

  /** A repo with these files on `branch` (as if the owner had committed them). */
  seed(branch: string, files: Record<string, string>): string {
    const tree = new Map<string, string>();
    for (const [path, content] of Object.entries(files)) {
      tree.set(path, this.saveBlob(Buffer.from(content)));
    }
    return this.commit(branch, tree, 'seed');
  }

  /** Someone else's commit on top of the branch: these files changed (null: deleted), the rest as it was. */
  commitAs(
    author: string,
    changes: Record<string, string | Uint8Array | null>,
    message = 'Edit',
    branch = 'main',
  ): string {
    const tree = new Map(this.refs.has(branch) ? this.filesAt(branch) : []);
    for (const [path, content] of Object.entries(changes)) {
      if (content === null) tree.delete(path);
      else tree.set(path, this.saveBlob(Buffer.from(content as string)));
    }
    const sha = this.commit(branch, tree, message);
    this.commits.get(sha)!.author = author;
    return sha;
  }

  /** The files on the branch, as text. */
  textsAt(branch = 'main'): Record<string, string> {
    return Object.fromEntries(
      [...this.filesAt(branch)].map(([path, sha]) => [
        path,
        Buffer.from(this.blobs.get(sha)!).toString(),
      ]),
    );
  }

  /** The branch's commit messages, newest first. */
  log(branch = 'main'): string[] {
    return this.ancestry(this.refs.get(branch)!).map((sha) => this.commits.get(sha)!.message);
  }

  private saveBlob(bytes: Uint8Array): string {
    const sha = gitBlobSha(bytes);
    this.blobs.set(sha, bytes);
    return sha;
  }

  /** The commit and everything before it, newest first. */
  private ancestry(sha: string): string[] {
    const list: string[] = [];
    for (let at: string | undefined = sha; at; at = this.commits.get(at)?.parents[0]) list.push(at);
    return list;
  }

  private commitJson(sha: string) {
    const commit = this.commits.get(sha)!;
    return {
      sha,
      commit: {
        message: commit.message,
        author: { name: commit.author ?? 'bot' },
        tree: { sha: commit.tree },
      },
      author: commit.author ? { login: commit.author } : null,
    };
  }

  commit(branch: string, tree: Map<string, string>, message: string): string {
    const treeSha = this.saveTree(tree);
    const parent = this.refs.get(branch);
    const sha = hash(`commit ${treeSha} ${parent ?? ''} ${message} ${(this.counter += 1)}`);
    this.commits.set(sha, { tree: treeSha, parents: parent ? [parent] : [], message });
    this.refs.set(branch, sha);
    return sha;
  }

  filesAt(branch: string): Map<string, string> {
    const commit = this.commits.get(this.refs.get(branch)!)!;
    return this.trees.get(commit.tree)!;
  }

  private saveTree(tree: Map<string, string>): string {
    const sha = hash(
      [...tree]
        .toSorted(([a], [b]) => a.localeCompare(b))
        .map(([path, blob]) => `${path}:${blob}`)
        .join('\n'),
    );
    this.trees.set(sha, new Map(tree));
    return sha;
  }

  count(route: string): number {
    return this.calls.filter((call) => call.route === route).length;
  }

  request: GitHubRequest = async (route, params = {}) => {
    this.calls.push({ route, params });
    const empty = this.commits.size === 0;
    const gitData = route.includes('/git/');
    if (empty && gitData) throw new FakeRequestError(409, 'Git Repository is empty.');
    switch (route) {
      case 'GET /repos/{owner}/{repo}':
        return { status: 200, data: {} };
      case 'GET /repos/{owner}/{repo}/git/ref/{ref}': {
        const sha = this.refs.get(String(params.ref).replace(/^heads\//, ''));
        if (!sha) throw new FakeRequestError(404, 'Not Found');
        return { status: 200, data: { object: { sha } } };
      }
      case 'GET /repos/{owner}/{repo}/git/commits/{commit_sha}': {
        const commit = this.commits.get(String(params.commit_sha))!;
        return { status: 200, data: { tree: { sha: commit.tree } } };
      }
      case 'GET /repos/{owner}/{repo}/git/trees/{tree_sha}': {
        const tree = this.trees.get(String(params.tree_sha))!;
        return {
          status: 200,
          data: {
            truncated: false,
            tree: [...tree].map(([path, sha]) => ({
              path,
              sha,
              type: this.modes.get(path) === '160000' ? 'commit' : 'blob',
              mode: this.modes.get(path) ?? '100644',
              size: this.blobs.get(sha)?.byteLength ?? 0,
            })),
          },
        };
      }
      case 'POST /repos/{owner}/{repo}/git/blobs': {
        const sha = this.saveBlob(Buffer.from(String(params.content), 'base64'));
        return { status: 201, data: { sha } };
      }
      case 'GET /repos/{owner}/{repo}/git/blobs/{file_sha}': {
        const bytes = this.blobs.get(String(params.file_sha));
        if (!bytes) throw new FakeRequestError(404, 'Not Found');
        return {
          status: 200,
          data: { content: Buffer.from(bytes).toString('base64'), encoding: 'base64' },
        };
      }
      case 'GET /repos/{owner}/{repo}/compare/{basehead}': {
        const [base, head] = String(params.basehead).split('...') as [string, string];
        if (!this.commits.has(base) || !this.commits.has(head)) {
          throw new FakeRequestError(404, 'Not Found');
        }
        const before = this.ancestry(base);
        const after = this.ancestry(head);
        const mergeBase = after.find((sha) => before.includes(sha));
        if (!mergeBase) throw new FakeRequestError(404, 'No common ancestor');
        const ahead = after.slice(0, after.indexOf(mergeBase));
        const behind = before.indexOf(mergeBase);
        const status = behind
          ? ahead.length
            ? 'diverged'
            : 'behind'
          : ahead.length
            ? 'ahead'
            : 'identical';
        return {
          status: 200,
          data: {
            status,
            merge_base_commit: { sha: mergeBase },
            total_commits: ahead.length,
            commits: ahead.toReversed().map((sha) => this.commitJson(sha)),
          },
        };
      }
      case 'GET /repos/{owner}/{repo}/commits': {
        if (empty) throw new FakeRequestError(409, 'Git Repository is empty.');
        const path = params.path as string | undefined;
        const start = (params.sha as string | undefined) ?? [...this.refs.values()][0]!;
        const blobAt = (sha: string | undefined) =>
          sha && path ? this.trees.get(this.commits.get(sha)!.tree)!.get(path) : undefined;
        const list = this.ancestry(start).filter(
          (sha) => !path || blobAt(sha) !== blobAt(this.commits.get(sha)!.parents[0]),
        );
        return {
          status: 200,
          data: list.slice(0, Number(params.per_page ?? 30)).map((sha) => this.commitJson(sha)),
        };
      }
      case 'POST /repos/{owner}/{repo}/git/trees': {
        const base =
          typeof params.base_tree === 'string' ? this.trees.get(params.base_tree)! : new Map();
        const tree = new Map(base);
        for (const entry of params.tree as {
          path: string;
          sha?: string | null;
          content?: string;
        }[]) {
          if (entry.sha === null) tree.delete(entry.path);
          else if (entry.content !== undefined) {
            tree.set(entry.path, this.saveBlob(Buffer.from(entry.content)));
          } else {
            if (!this.blobs.has(entry.sha!)) throw new FakeRequestError(422, 'unknown blob');
            tree.set(entry.path, entry.sha!);
          }
        }
        return { status: 201, data: { sha: this.saveTree(tree) } };
      }
      case 'POST /repos/{owner}/{repo}/git/commits': {
        const sha = hash(`commit ${String(params.tree)} ${(this.counter += 1)}`);
        this.commits.set(sha, {
          tree: String(params.tree),
          parents: params.parents as string[],
          message: String(params.message),
        });
        return { status: 201, data: { sha } };
      }
      case 'PATCH /repos/{owner}/{repo}/git/refs/{ref}': {
        const branch = String(params.ref).replace(/^heads\//, '');
        if (this.beforePatch) {
          const run = this.beforePatch;
          this.beforePatch = null;
          run();
        }
        if (this.protectedBranches.has(branch)) {
          throw new FakeRequestError(
            422,
            `Protected branch update failed for refs/heads/${branch}.`,
          );
        }
        if (params.force) throw new Error('force pushes are not allowed');
        const commit = this.commits.get(String(params.sha))!;
        if (commit.parents[0] !== this.refs.get(branch)) {
          throw new FakeRequestError(422, 'Update is not a fast forward');
        }
        this.refs.set(branch, String(params.sha));
        return { status: 200, data: {} };
      }
      case 'POST /repos/{owner}/{repo}/git/refs': {
        this.refs.set(String(params.ref).replace(/^refs\/heads\//, ''), String(params.sha));
        return { status: 201, data: {} };
      }
      case 'PUT /repos/{owner}/{repo}/contents/{path}': {
        const tree = new Map<string, string>();
        tree.set(String(params.path), this.saveBlob(Buffer.from(String(params.content), 'base64')));
        const commit = this.commit(String(params.branch), tree, String(params.message));
        return { status: 201, data: { commit: { sha: commit } } };
      }
      default:
        throw new FakeRequestError(404, `unhandled ${route}`);
    }
  };
}

/** `vi.fn` typed by its implementation (the lint wants mock types spelled out). */
export function mockFn<T extends (...args: never[]) => unknown>(implementation?: T): Mock<T> {
  return vi.fn<T>(implementation);
}

/** The few Redis commands the GitHub code uses (strings with NX, hashes, delete). Expiry is ignored. */
export class FakeRedis {
  strings = new Map<string, string>();
  hashes = new Map<string, Map<string, string>>();

  set = async (key: string, value: string, ...args: unknown[]): Promise<'OK' | null> => {
    if (args.includes('NX') && this.strings.has(key)) return null;
    this.strings.set(key, value);
    return 'OK';
  };

  get = async (key: string): Promise<string | null> => this.strings.get(key) ?? null;

  getdel = async (key: string): Promise<string | null> => {
    const value = this.strings.get(key) ?? null;
    this.strings.delete(key);
    return value;
  };

  del = async (...keys: string[]): Promise<number> => {
    let removed = 0;
    for (const key of keys) {
      if (this.strings.delete(key)) removed += 1;
      if (this.hashes.delete(key)) removed += 1;
    }
    return removed;
  };

  hset = async (key: string, field: string, value: string): Promise<number> => {
    const table = this.hashes.get(key) ?? new Map<string, string>();
    table.set(field, value);
    this.hashes.set(key, table);
    return 1;
  };

  hgetall = async (key: string): Promise<Record<string, string>> =>
    Object.fromEntries(this.hashes.get(key) ?? []);

  hdel = async (key: string, ...fields: string[]): Promise<number> =>
    fields.filter((field) => this.hashes.get(key)?.delete(field)).length;

  expire = async (): Promise<number> => 1;

  /** The one script in use: release a lock that's still ours. */
  eval = async (_script: string, _keys: number, key: string, token: string): Promise<number> =>
    this.strings.get(key) === token ? this.del(key) : 0;
}
