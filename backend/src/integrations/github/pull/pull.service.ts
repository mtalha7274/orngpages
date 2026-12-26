import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { GitHubCommitDto, GitHubPullDto } from '@repo/shared';
import { scrubSecrets } from '@repo/shared/app';
import { backendModeOf } from '@repo/shared/backend';
import { type EntityManager, In, Not, type Repository } from 'typeorm';
import { AppDbService } from '../../../apps/app-db.service';
import { reviewAccess } from '../../../code/access-review';
import { CodeStoreService, type FileEdit } from '../../../code/code-store.service';
import { APP_AUTH_FILE, APP_SCHEMA_FILE, ownerWording } from '../../../code/owner-save-checks';
import {
  AgentRunEntity,
  CodeVersionEntity,
  type GitHubLinkHold,
  type ProjectEntity,
  ProjectGitHubLinkEntity,
} from '../../../database/entities';
import { VERSION_TRAILER } from '../commit-message';
import { describeError, GitHubPushError } from '../errors';
import { GitHubExportSource } from '../export-source';
import type { GitHubRequest, Head } from '../push';
import { heldImages, RepoImages } from './bring-images';
import {
  importIntoProject,
  readPullTexts,
  type RepoExport,
  shownImages,
  toRepoExport,
} from './import-tree';
import {
  type IgnoredPath,
  type PlanInput,
  planPull,
  type PullConflict,
  type RepoEntry,
} from './plan-pull';
import { type Comparison, type RepoCommit, RepoReader } from './repo-reader';
import { repoPathKind } from './repo-paths';

/** GC11.2: checked against the tree before anything is downloaded. */
export const MAX_PULL_FILES = 400;
export const MAX_PULL_BYTES = 60 * 1024 * 1024;
/** What the card lists. */
const MAX_COMMITS_SHOWN = 5;
const MAX_PATHS_SHOWN = 50;
const MAX_MESSAGE = 600;

export interface PullContext {
  link: ProjectGitHubLinkEntity;
  /** Read just now: its head version is the one the merge is worked out on. */
  project: ProjectEntity;
  request: GitHubRequest;
  owner: string;
  repo: string;
  head: Head;
}

/**
 * `synced`: the project and the branch's head agree on everything that comes in. `busy`: the project is being changed
 * right now; asked again shortly. `gone`: the link was removed or changed meanwhile.
 */
export type PullOutcome = 'synced' | 'busy' | 'gone';

class ProjectBusy extends Error {}
class LinkGone extends Error {}

interface Base {
  shas: ReadonlyMap<string, string>;
  isCommit: boolean;
  read: (sha: string) => Promise<Uint8Array>;
  /** Without a commit to go by: the paths our last push wrote, as that version exported them. */
  pushedPaths: string[];
}

const NOTHING_READ = () => Promise.reject(new Error('no base to read from'));

/**
 * GC11: commits made on GitHub, or on someone's computer and pushed there, come back into the project. Three-way per
 * file against the last commit both sides agreed on; saved through the code store like a hand save (its rules, its
 * build check), as one version with Undo, or not at all. What needs the owner is thrown as a `GitHubPushError` with a
 * hold, and until they answer nothing goes in or out. It only ever changes the draft.
 */
@Injectable()
export class GitHubPullService {
  private readonly logger = new Logger('github');

  constructor(
    private readonly store: CodeStoreService,
    private readonly exportSource: GitHubExportSource,
    private readonly images: RepoImages,
    private readonly appDb: AppDbService,
    @InjectRepository(ProjectGitHubLinkEntity)
    private readonly links: Repository<ProjectGitHubLinkEntity>,
    @InjectRepository(CodeVersionEntity) private readonly versions: Repository<CodeVersionEntity>,
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
  ) {}

  async pull(ctx: PullContext): Promise<PullOutcome> {
    const { link, project, head } = ctx;
    const reader = new RepoReader(ctx.request, ctx.owner, ctx.repo);
    // The AI works on the project: its next save would be on files we're about to change.
    if (await this.running(project.id)) return 'busy';
    // The head version first: a save after this is then noticed by the store.
    const versionId = project.codeVersionId;
    const files = await this.store.readFiles(project.id);

    const comparison = link.syncedCommitSha
      ? await reader.compare(link.syncedCommitSha, head.commitSha)
      : null;
    const base = await this.base(link, comparison, reader);
    const theirs = await reader.tree(head.commitSha);
    if (!theirs || !base) {
      throw this.blocked(ctx, null, null, 'The repository has more files than we can compare.');
    }
    const held = heldImages(link.importedImages, (path) => base.shas.get(path));
    const ours = toRepoExport(
      await this.exportSource.load(project.id, files, held.byUrl),
      held.shas,
    );
    const input: PlanInput = {
      base: base.shas,
      baseIsCommit: base.isCommit,
      theirs,
      ours: ours.shas,
      supabase: backendModeOf(files) === 'supabase',
      choices: this.choices(link, head.commitSha, ours),
    };
    if (link.decision?.replace && link.decision.headSha === head.commitSha) {
      return this.keepOurs(ctx, base, input);
    }
    await this.refuseOtherProject(ctx, comparison);

    const plan = planPull(input);
    const incoming = [...plan.take, ...plan.merge, ...plan.images].map((item) => item.path);
    this.checkSize(ctx, incoming, theirs);
    const read = (sha: string) => base.read(sha).catch(() => reader.blob(sha));
    const texts = await readPullTexts(plan, ours, read);
    if (texts.blocked) throw await this.unreadable(ctx, reader, texts.blocked);
    if (texts.conflicts.length) throw this.conflict(ctx, texts.conflicts);

    // CE1.18: before anything is saved (or a photo imported).
    const withoutImages = importIntoProject({
      project: files,
      ours,
      texts: texts.texts,
      images: new Map(),
    });
    await this.confirmAccess(ctx, files, withoutImages);

    const images = union(
      plan.images.map((image) => image.path),
      shownImages(texts.texts.values(), theirs),
    );
    this.checkSize(ctx, union(incoming, images), theirs);
    const brought = await this.images.bring({
      link,
      paths: images,
      theirs,
      ours,
      read: (sha) => reader.blob(sha),
      remember: async (imported) => {
        await this.links.update(link.id, { importedImages: imported });
      },
    });
    if (brought.blocked) throw await this.unreadable(ctx, reader, brought.blocked);

    const next = importIntoProject({
      project: files,
      ours,
      texts: texts.texts,
      images: brought.urls,
    });
    const edits = changedFiles(files, next);
    const commits = await this.commits(ctx, comparison, reader);
    const written = [...texts.texts].flatMap(([path, text]) => (text === null ? [] : [path]));
    const patch: LinkPatch = {
      ...AGREED,
      syncedCommitSha: head.commitSha,
      importedImages: brought.imported,
      lastPushedPaths: union(link.lastPushedPaths, base.pushedPaths, written),
      lastPull: pullRecord(ctx, commits, edits, next, [
        ...plan.ignored,
        ...texts.ignored,
        ...brought.ignored,
      ]),
    };
    if (!edits.length) return this.agree(link, patch);
    return this.save(ctx, reader, { edits, versionId, patch, commits, merged: texts.merged });
  }

  /** One version through the build gate; the link moves on in the same transaction, so both happen or neither. */
  private async save(
    ctx: PullContext,
    reader: RepoReader,
    input: {
      edits: FileEdit[];
      versionId: string | null;
      patch: LinkPatch;
      commits: PulledCommits;
      merged: PullConflict[];
    },
  ): Promise<PullOutcome> {
    const { link, project } = ctx;
    const { edits, patch } = input;
    let result;
    try {
      result = await this.store.applyEdits(project.id, project.userId, edits, {
        source: 'OWNER',
        userId: link.userId,
        summary: versionSummary(input.commits),
        baseVersionId: input.versionId,
        external: { clientName: 'GitHub' },
        beforePersist: async (manager, locked) => {
          // Asked again with the project locked: an AI run can't have started in between.
          if (await this.running(project.id, manager)) throw new ProjectBusy();
          await this.stillLinked(manager, link, locked);
          await manager.getRepository(ProjectGitHubLinkEntity).update(link.id, patch);
        },
      });
    } catch (error) {
      if (error instanceof ProjectBusy) return 'busy';
      if (error instanceof LinkGone) return 'gone';
      throw error;
    }
    if (result.ok) {
      const lastPull = patch.lastPull && { ...patch.lastPull, versionId: result.versionId };
      await this.links.update(link.id, { lastPull });
      Object.assign(link, patch, { lastPull });
      // O30, as for the Code view: site code written here is a finished first build.
      if (
        !project.firstBuildCompletedAt &&
        edits.some((edit) => edit.kind === 'write' && edit.path.startsWith('src/'))
      ) {
        await this.store.markFirstBuildDone(project.id);
      }
      this.logger.log(
        `github.pulled projectId=${project.id} files=${edits.length} commits=${input.commits.total}`,
      );
      return 'synced';
    }
    if (result.code === 'NOTHING_CHANGED') return this.agree(link, patch);
    // Someone saved the same file meanwhile: worked out again on the new code.
    if (result.code === 'CONFLICT') return 'busy';
    // The two versions fit line by line but not as a site: the owner picks one instead of getting a broken mix.
    if (input.merged.length) throw this.conflict(ctx, input.merged);
    const [problem] = ownerWording(result.diagnostics);
    const file =
      problem?.file ??
      edits
        .map((edit) => (edit.kind === 'rename' ? edit.to : edit.path))
        .find((path) => result.message.includes(path)) ??
      null;
    throw this.blocked(
      ctx,
      await reader.lastCommitTo(file, ctx.head.commitSha),
      file,
      problem?.message ?? result.message,
      problem?.line ?? null,
    );
  }

  /**
   * GC11.6 "put our version on top": everything on the branch counts as seen, so the next push (an ordinary commit on
   * top) puts this project's files back and takes away the code files their commits added.
   */
  private async keepOurs(ctx: PullContext, base: Base, input: PlanInput): Promise<PullOutcome> {
    const added = [...input.theirs.keys()].filter(
      (path) =>
        !base.shas.has(path) &&
        !input.ours.has(path) &&
        repoPathKind(path, input.supabase).kind === 'code',
    );
    this.logger.log(`github.kept_ours projectId=${ctx.project.id} removed=${added.length}`);
    return this.agree(ctx.link, {
      ...AGREED,
      syncedCommitSha: ctx.head.commitSha,
      lastPushedPaths: union(ctx.link.lastPushedPaths, base.pushedPaths, added),
    });
  }

  /** Nothing to save: only the link moves on. */
  private async agree(link: ProjectGitHubLinkEntity, patch: LinkPatch): Promise<PullOutcome> {
    const { affected } = await this.links.update({ id: link.id, repoId: link.repoId }, patch);
    if (!affected) return 'gone';
    Object.assign(link, patch);
    return 'synced';
  }

  private async running(projectId: string, manager?: EntityManager): Promise<boolean> {
    const runs = manager ? manager.getRepository(AgentRunEntity) : this.runs;
    return runs.exists({ where: { projectId, status: 'RUNNING' } });
  }

  /** The owner may have disconnected, relinked or moved the project while we were reading. */
  private async stillLinked(
    manager: EntityManager,
    link: ProjectGitHubLinkEntity,
    project: ProjectEntity,
  ): Promise<void> {
    const now = await manager.getRepository(ProjectGitHubLinkEntity).findOne({
      where: { id: link.id },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !now ||
      now.repoId !== link.repoId ||
      now.syncedCommitSha !== link.syncedCommitSha ||
      now.userId !== project.userId
    ) {
      throw new LinkGone();
    }
  }

  /**
   * GC11.1, what both sides agreed on last: the synced commit; where history was rewritten, the last commit still
   * shared; where GitHub doesn't know ours any more, the version we pushed last; else nothing (every difference is
   * then a question). Null: too many files to compare.
   */
  private async base(
    link: ProjectGitHubLinkEntity,
    comparison: Comparison | null,
    reader: RepoReader,
  ): Promise<Base | null> {
    if (comparison) {
      const tree = await reader.tree(
        comparison.status === 'ahead' ? link.syncedCommitSha! : comparison.mergeBase,
      );
      return (
        tree && {
          shas: new Map([...tree].map(([path, entry]) => [path, entry.sha])),
          isCommit: true,
          read: NOTHING_READ,
          pushedPaths: [],
        }
      );
    }
    if (link.lastPushedVersionId) {
      try {
        const pushed = toRepoExport(
          await this.exportSource.load(
            link.projectId,
            await this.store.filesAt(link.projectId, link.lastPushedVersionId),
          ),
        );
        const bySha = new Map(
          [...pushed.texts].map(([path, text]) => [pushed.shas.get(path)!, Buffer.from(text)]),
        );
        return {
          shas: pushed.shas,
          isCommit: false,
          read: async (sha) => bySha.get(sha) ?? NOTHING_READ(),
          pushedPaths: [...pushed.texts.keys()],
        };
      } catch (error) {
        this.logger.warn(`github.base_unknown projectId=${link.projectId} ${describeError(error)}`);
      }
    }
    return { shas: new Map(), isCommit: false, read: NOTHING_READ, pushedPaths: [] };
  }

  /** GC11.5: only for the commit they were shown, and only while our side of the file is what they saw. */
  private choices(
    link: ProjectGitHubLinkEntity,
    headSha: string,
    ours: RepoExport,
  ): PlanInput['choices'] {
    const { decision } = link;
    if (!decision?.files || decision.headSha !== headSha) return new Map();
    return new Map(
      Object.entries(decision.files)
        .filter(([path, chosen]) => (ours.shas.get(path) ?? null) === chosen.ours)
        .map(([path, chosen]) => [path, chosen.choice]),
    );
  }

  /** Two projects on one repo would keep replacing each other's site. The trailer is only a hint: it can only stop us. */
  private async refuseOtherProject(ctx: PullContext, comparison: Comparison | null): Promise<void> {
    const pattern = new RegExp(`^${VERSION_TRAILER}:\\s*([0-9a-f-]{36})\\s*$`, 'gim');
    const ids = [
      ...new Set(
        (comparison?.messages ?? []).flatMap((message) =>
          [...message.matchAll(pattern)].map((match) => match[1]!.toLowerCase()),
        ),
      ),
    ].filter((id) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id));
    if (!ids.length) return;
    const other = await this.versions.exists({
      where: { id: In(ids), projectId: Not(ctx.project.id) },
    });
    if (other) {
      throw this.blocked(
        ctx,
        comparison!.commits.at(-1) ?? null,
        null,
        'Another project also pushes to this repository. Give each project its own: disconnect one of them.',
      );
    }
  }

  private checkSize(
    ctx: PullContext,
    paths: readonly string[],
    theirs: ReadonlyMap<string, RepoEntry>,
  ): void {
    const bytes = paths.reduce((sum, path) => sum + (theirs.get(path)?.size ?? 0), 0);
    if (paths.length > MAX_PULL_FILES || bytes > MAX_PULL_BYTES) {
      throw this.blocked(
        ctx,
        null,
        null,
        `That's too much at once: at most ${MAX_PULL_FILES} changed files and ${MAX_PULL_BYTES / 1024 / 1024} MB can come in together.`,
      );
    }
  }

  private async confirmAccess(
    ctx: PullContext,
    before: ReadonlyMap<string, string>,
    after: ReadonlyMap<string, string>,
  ): Promise<void> {
    const confirmation = await reviewAccess(this.appDb, ctx.project.id, before, after);
    if (!confirmation) return;
    // The yes is for these exact rules at this exact commit.
    const key = createHash('sha256')
      .update(
        JSON.stringify([
          ctx.head.commitSha,
          after.get(APP_SCHEMA_FILE) ?? null,
          after.get(APP_AUTH_FILE) ?? null,
        ]),
      )
      .digest('hex');
    if (ctx.link.decision?.accessKey === key) return;
    throw this.hold('access_confirm', null, {
      kind: 'access_confirm',
      headSha: ctx.head.commitSha,
      key,
      details: confirmation.details,
    });
  }

  private async commits(
    ctx: PullContext,
    comparison: Comparison | null,
    reader: RepoReader,
  ): Promise<PulledCommits> {
    if (comparison) return { shown: comparison.commits, total: comparison.total };
    const latest = await reader.lastCommitTo(null, ctx.head.commitSha);
    return { shown: latest ? [latest] : [], total: latest ? 1 : 0 };
  }

  private hold(
    code: 'conflict' | 'pull_blocked' | 'access_confirm',
    file: string | null,
    hold: GitHubLinkHold,
  ): GitHubPushError {
    return new GitHubPushError(code, `${code} file=${file ?? '-'}`, file, hold);
  }

  private conflict(ctx: PullContext, conflicts: PullConflict[]): GitHubPushError {
    const first = conflicts[0]!.path;
    const more = conflicts.length - 1;
    return this.hold(
      'conflict',
      more === 0 ? first : `${first} and ${more} more ${more === 1 ? 'file' : 'files'}`,
      { kind: 'conflict', headSha: ctx.head.commitSha, files: conflicts },
    );
  }

  private async unreadable(
    ctx: PullContext,
    reader: RepoReader,
    problem: IgnoredPath,
  ): Promise<GitHubPushError> {
    return this.blocked(
      ctx,
      await reader.lastCommitTo(problem.path, ctx.head.commitSha),
      problem.path,
      `${problem.path} can't come in: ${problem.reason}.`,
    );
  }

  private blocked(
    ctx: PullContext,
    commit: RepoCommit | null,
    file: string | null,
    message: string,
    line: number | null = null,
  ): GitHubPushError {
    return this.hold('pull_blocked', file, {
      kind: 'pull_blocked',
      headSha: ctx.head.commitSha,
      commit: commit && commitDto(ctx.link, commit),
      file,
      line,
      message: message.slice(0, MAX_MESSAGE),
    });
  }
}

interface PulledCommits {
  shown: RepoCommit[];
  total: number;
}

type LinkPatch = Partial<
  Pick<
    ProjectGitHubLinkEntity,
    | 'status'
    | 'errorCode'
    | 'lastError'
    | 'notifiedErrorCode'
    | 'hold'
    | 'decision'
    | 'syncedCommitSha'
    | 'importedImages'
    | 'lastPushedPaths'
    | 'lastPull'
  >
>;

/** Both sides agree again: nothing waits for the owner any more. */
const AGREED = {
  status: 'active',
  errorCode: null,
  lastError: null,
  notifiedErrorCode: null,
  hold: null,
  decision: null,
} as const satisfies LinkPatch;

const union = (...lists: readonly (readonly string[])[]) => [...new Set(lists.flat())].toSorted();

function changedFiles(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): FileEdit[] {
  const edits: FileEdit[] = [];
  for (const [path, content] of after) {
    if (before.get(path) !== content) edits.push({ kind: 'write', path, content });
  }
  for (const path of before.keys()) {
    if (!after.has(path)) edits.push({ kind: 'delete', path });
  }
  return edits;
}

function commitDto(link: ProjectGitHubLinkEntity, commit: RepoCommit): GitHubCommitDto {
  return {
    sha: commit.sha,
    url: `https://github.com/${link.repoFullName}/commit/${commit.sha}`,
    message: commit.message,
    author: commit.author,
  };
}

/** GC11.2: the version's name in the history: which commits, by whom. */
function versionSummary(commits: PulledCommits): string {
  const authors = [...new Set(commits.shown.map((commit) => commit.author))];
  const by = authors.length
    ? ` by ${authors.slice(0, 3).join(', ')}${authors.length > 3 ? ' and others' : ''}`
    : '';
  const [only] = commits.shown;
  return commits.total === 1 && only
    ? `From GitHub: ${only.message}${by}`
    : `${commits.total || 'New'} commits from GitHub${by}`;
}

function pullRecord(
  ctx: PullContext,
  commits: PulledCommits,
  edits: FileEdit[],
  next: ReadonlyMap<string, string>,
  ignored: IgnoredPath[],
): GitHubPullDto {
  const files = edits.map((edit) => (edit.kind === 'rename' ? edit.to : edit.path)).toSorted();
  return {
    at: new Date().toISOString(),
    commits: commits.shown.slice(-MAX_COMMITS_SHOWN).map((commit) => commitDto(ctx.link, commit)),
    total: commits.total,
    files: files.slice(0, MAX_PATHS_SHOWN),
    ignored: ignored.slice(0, MAX_PATHS_SHOWN),
    secretFiles: files.filter((path) => scrubSecrets(next.get(path) ?? '').found),
    versionId: null,
  };
}
