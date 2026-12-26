import { scrubSecrets } from '@repo/shared/app';
import { errorStatus } from '../errors';
import { gitBlobSha, type GitHubRequest } from '../push';
import type { RepoEntry } from './plan-pull';

/** GC11.1: one commit as the owner sees it. Everything in it was typed by someone else, so it's cut and cleaned. */
export interface RepoCommit {
  sha: string;
  message: string;
  author: string;
}

export interface Comparison {
  status: 'ahead' | 'behind' | 'identical' | 'diverged';
  /** The last commit both share. */
  mergeBase: string;
  /** What `head` has on top of it, oldest first (GitHub gives the first 100). */
  commits: RepoCommit[];
  /** The full messages, for the trailers. */
  messages: string[];
  total: number;
}

interface CommitJson {
  sha: string;
  commit?: { message?: string; author?: { name?: string } | null };
  author?: { login?: string } | null;
}

const MAX_LISTED = 100;
const MAX_MESSAGE = 100;

/** One line, no control characters, nothing that looks like a key. */
function plain(text: string, max: number): string {
  // eslint-disable-next-line no-control-regex -- what's being removed
  const line = text.split('\n')[0]!.replaceAll(/[\u0000-\u001F\u007F‪-‮⁦-⁩]/g, '');
  const clean = scrubSecrets(line).text.trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function toCommit(item: CommitJson): RepoCommit {
  return {
    sha: item.sha,
    message: plain(item.commit?.message ?? '', MAX_MESSAGE) || 'No message',
    author: plain(item.author?.login ?? item.commit?.author?.name ?? '', 60) || 'someone',
  };
}

/** GC11.1: reads one repo with the token scoped to it: commits, trees and blobs, nothing else. */
export class RepoReader {
  constructor(
    private readonly request: GitHubRequest,
    private readonly owner: string,
    private readonly repo: string,
  ) {}

  private get(route: string, params: Record<string, unknown>) {
    return this.request(route, { owner: this.owner, repo: this.repo, ...params });
  }

  /** Null when GitHub knows no line between the two (a commit that's gone, or a repo started over). */
  async compare(base: string, head: string): Promise<Comparison | null> {
    try {
      const { data } = await this.get('GET /repos/{owner}/{repo}/compare/{basehead}', {
        basehead: `${base}...${head}`,
        per_page: MAX_LISTED,
      });
      const json = data as {
        status: Comparison['status'];
        merge_base_commit: { sha: string };
        commits: CommitJson[];
        total_commits?: number;
      };
      return {
        status: json.status,
        mergeBase: json.merge_base_commit.sha,
        commits: json.commits.map(toCommit),
        messages: json.commits.map((item) => item.commit?.message ?? ''),
        total: json.total_commits ?? json.commits.length,
      };
    } catch (error) {
      const status = errorStatus(error);
      if (status === 404 || status === 422) return null;
      throw error;
    }
  }

  /** The newest commit up to `head` that touched `path`; null when GitHub can't say. */
  async lastCommitTo(path: string | null, head: string): Promise<RepoCommit | null> {
    try {
      const { data } = await this.get('GET /repos/{owner}/{repo}/commits', {
        sha: head,
        ...(path ? { path } : {}),
        per_page: 1,
      });
      const latest = (data as CommitJson[])[0];
      return latest ? toCommit(latest) : null;
    } catch {
      return null;
    }
  }

  /** Every file at a commit; null when the repo has more than GitHub lists in one answer. */
  async tree(commitSha: string): Promise<Map<string, RepoEntry> | null> {
    const commit = await this.get('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
      commit_sha: commitSha,
    });
    const { data } = await this.get('GET /repos/{owner}/{repo}/git/trees/{tree_sha}', {
      tree_sha: (commit.data as { tree: { sha: string } }).tree.sha,
      recursive: '1',
    });
    const json = data as {
      truncated?: boolean;
      tree: { path: string; type: string; sha: string; size?: number; mode?: string }[];
    };
    if (json.truncated) return null;
    return new Map(
      json.tree
        .filter((entry) => entry.type !== 'tree')
        .map((entry) => [
          entry.path,
          { sha: entry.sha, size: entry.size ?? 0, mode: entry.mode ?? '100644' },
        ]),
    );
  }

  /** A file's bytes, checked against the id they were asked by. */
  async blob(sha: string): Promise<Uint8Array> {
    const { data } = await this.get('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
      file_sha: sha,
    });
    const bytes = Buffer.from((data as { content: string }).content, 'base64');
    if (gitBlobSha(bytes) !== sha) throw new Error('github blob does not match its id');
    return bytes;
  }
}
