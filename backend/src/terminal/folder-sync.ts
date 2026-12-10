// oxlint-disable no-await-in-loop -- the folder is read and written one file at a time, in order
import { createHash } from 'node:crypto';
import { type FSWatcher, watch } from 'node:fs';
import { lstat, mkdir, readdir, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type CodeDiagnostic, isLockedPath, isManagedPath, MAX_FILE_BYTES } from '@repo/shared';
import type { FileEdit } from '../code/code-store.service';
import {
  insideFolder,
  isScannedDir,
  isSyncedPath,
  STATE_DIR,
  toProjectPath,
} from './terminal-paths';

/** What the folder sync needs from the code store (`TerminalStore` in the app, a fake in tests). */
export interface SyncStore {
  readFiles(projectId: string): Promise<Map<string, string>>;
  lockedPaths(projectId: string): Promise<readonly string[]>;
  /** Saves through the build gate as the owner's outside AI (`EXTERNAL`), refused when a file's sha isn't `expect`'s. */
  save(
    projectId: string,
    edits: FileEdit[],
    expect: Record<string, string | null>,
    summary: string,
  ): Promise<SyncSaveResult>;
}

export type SyncSaveResult =
  | { ok: true; versionId: string; paths: string[] }
  | {
      ok: false;
      code: 'EDIT_FAILED' | 'BUILD_FAILED' | 'CONFLICT' | 'NOTHING_CHANGED' | 'BUSY';
      message: string;
      hint?: string;
      diagnostics: CodeDiagnostic[];
    };

/** The last thing the sync did, for the Terminal panel and `.orngpages/last-save.md`. */
export interface SyncStatus {
  state: 'idle' | 'saved' | 'refused' | 'conflict' | 'busy' | 'error';
  at: string | null;
  message: string | null;
  paths: string[];
  diagnostics: CodeDiagnostic[];
}

/** The base: each synced file's sha as both sides last agreed on it. Kept in the folder, so a restart resumes. */
const BASE_FILE = `${STATE_DIR}/sync.json`;
const STATUS_FILE = `${STATE_DIR}/last-save.md`;
const CONFLICTS_DIR = `${STATE_DIR}/conflicts`;
/** A file this big isn't a site file (the store takes at most `MAX_FILE_BYTES`); it's reported, not read. */
const MAX_READ_BYTES = MAX_FILE_BYTES * 2;
/** Stop scanning past this many files: something other than a site was put in the folder. */
const MAX_SCANNED_FILES = 1000;
const DEBOUNCE_MS = 300;
/** A save refused because the builder's AI is working is tried again after this long. */
const BUSY_RETRY_MS = 10_000;
const MAX_CONFLICT_RETRIES = 3;

export function sha(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * OPEN-SOURCE-PLAN OS5.1: a project as a real folder. `open` writes the project out; the watcher sends each change
 * made in the folder through the build gate (`SyncStore.save`, the same `applyEdits` an MCP client's write uses);
 * `pull` brings in what the builder's AI, the Code view or an MCP client saved meanwhile.
 *
 * Conflicts: a save carries each file's sha as last synced, so a file someone else changed since is refused; the
 * builder's version then wins and the folder's copy is kept in `.orngpages/conflicts/`. Locked files (the owner's code
 * locks) and generated files are put back as they are in the project. A change that doesn't build stays in the
 * folder, unsaved, with the reasons in `.orngpages/last-save.md`, for the AI in the terminal to fix.
 */
export class ProjectFolderSync {
  private base = new Map<string, string>();
  private watcher: FSWatcher | null = null;
  private timer: NodeJS.Timeout | null = null;
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  private conflictStreak = 0;
  private lastStatus: SyncStatus = {
    state: 'idle',
    at: null,
    message: null,
    paths: [],
    diagnostics: [],
  };

  constructor(
    private readonly projectId: string,
    readonly folder: string,
    private readonly store: SyncStore,
    private readonly options: {
      onStatus?: (status: SyncStatus) => void;
      now?: () => Date;
      log?: (message: string) => void;
    } = {},
  ) {}

  get status(): SyncStatus {
    return this.lastStatus;
  }

  /** Writes the project into the folder (keeping edits made there since the last sync), then starts watching. */
  async open(options: { watch?: boolean } = {}): Promise<void> {
    await mkdir(join(this.folder, STATE_DIR), { recursive: true });
    this.base = await this.readBase();
    await this.run(() => this.reconcile());
    if (options.watch !== false) this.startWatching();
    // Edits made in the folder while nothing was watching are saved now.
    await this.scanNow();
  }

  /** Stops watching. The folder stays, so the next open picks up where this one left off. */
  async close(): Promise<void> {
    this.closed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.watcher?.close();
    this.watcher = null;
    await this.queue;
  }

  /** Saves what changed in the folder now (the watcher calls this, debounced). */
  scanNow(): Promise<void> {
    return this.run(() => this.scan());
  }

  /** Brings the project's saved files into the folder (after someone else saved). */
  pull(): Promise<void> {
    return this.run(() => this.reconcile());
  }

  /** Called by the watcher: many writes in a row become one save. */
  schedule(delay = DEBOUNCE_MS): void {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.scanNow();
    }, delay);
  }

  private startWatching(): void {
    try {
      this.watcher = watch(this.folder, { recursive: true }, (_event, name) => {
        const path = name ? name.split('\\').join('/') : null;
        // Our own state changes are never site changes.
        if (path && (path === STATE_DIR || path.startsWith(`${STATE_DIR}/`))) return;
        this.schedule();
      });
      this.watcher.on('error', (error) =>
        this.options.log?.(`terminal.watch error: ${String(error)}`),
      );
    } catch (error) {
      // Without a watcher, saves still happen on the panel's poll (`scanNow`).
      this.options.log?.(`terminal.watch unavailable: ${String(error)}`);
    }
  }

  /** One sync step at a time: a scan and a pull never interleave. */
  private run(step: () => Promise<void>): Promise<void> {
    const next = this.queue.then(step).catch((error: unknown) => {
      this.options.log?.(`terminal.sync failed projectId=${this.projectId}: ${String(error)}`);
      return this.setStatus({
        state: 'error',
        message: 'Syncing the folder failed. Try again, or reopen the terminal.',
        paths: [],
        diagnostics: [],
      });
    });
    this.queue = next;
    return next;
  }

  /**
   * The project's saved files into the folder. For each file: changed only in the project → written; changed only in
   * the folder → left for `scan`; changed on both sides (or found without a base) → the project's wins and the
   * folder's copy goes to `.orngpages/conflicts/`.
   */
  private async reconcile(): Promise<void> {
    const saved = await this.syncedFiles();
    const disk = await this.scanDisk();
    const conflicts: string[] = [];
    for (const [path, content] of saved) {
      const savedSha = sha(content);
      const baseSha = this.base.get(path);
      const onDisk = disk.files.get(path);
      const diskSha = onDisk === undefined ? undefined : sha(onDisk);
      if (diskSha === savedSha) {
        this.base.set(path, savedSha);
        continue;
      }
      if (baseSha === savedSha) continue; // Changed only in the folder: `scan` saves it.
      if (onDisk !== undefined && (baseSha === undefined || diskSha !== baseSha)) {
        await this.keepAside(path, onDisk);
        conflicts.push(path);
      }
      await this.writeOut(path, content);
      this.base.set(path, savedSha);
    }
    for (const [path, baseSha] of this.base) {
      if (saved.has(path)) continue;
      // Gone from the project (deleted or renamed there).
      const onDisk = disk.files.get(path);
      if (onDisk !== undefined && sha(onDisk) !== baseSha) {
        await this.keepAside(path, onDisk);
        conflicts.push(path);
      }
      await this.removeOut(path);
      this.base.delete(path);
    }
    await this.writeBase();
    if (conflicts.length > 0) {
      await this.setStatus({
        state: 'conflict',
        message: `${conflicts.join(', ')} changed in the builder too. The builder's version is in the folder now; yours is in ${CONFLICTS_DIR}/.`,
        paths: conflicts,
        diagnostics: [],
      });
    }
  }

  /** What changed in the folder since the last sync, saved as one change. */
  private async scan(): Promise<void> {
    if (this.closed) return;
    const disk = await this.scanDisk();
    const edits: FileEdit[] = [];
    const expect: Record<string, string | null> = {};
    for (const [path, content] of disk.files) {
      const baseSha = this.base.get(path) ?? null;
      if (sha(content) === baseSha) continue;
      edits.push({ kind: 'write', path, content });
      expect[path] = baseSha;
    }
    for (const [path, baseSha] of this.base) {
      if (disk.files.has(path) || disk.tooLarge.includes(path)) continue;
      edits.push({ kind: 'delete', path });
      expect[path] = baseSha;
    }
    if (disk.tooLarge.length > 0 && edits.length === 0) {
      await this.setStatus({
        state: 'refused',
        message: `${disk.tooLarge.join(', ')} ${disk.tooLarge.length === 1 ? 'is' : 'are'} too big for a site file (at most ${MAX_FILE_BYTES / 1000} KB), so not saved.`,
        paths: disk.tooLarge,
        diagnostics: [],
      });
      return;
    }
    if (edits.length === 0) {
      // The folder matches the project again (a refused change undone, a broken file deleted): the old refusal no
      // longer describes it. A conflict stays: it says where the owner's copy was put.
      if (this.lastStatus.state === 'refused' || this.lastStatus.state === 'error') {
        await this.setStatus({
          state: 'idle',
          message: 'The folder matches the project.',
          paths: [],
          diagnostics: [],
        });
      }
      return;
    }

    // Locked files (the owner's code locks) and generated files can't be changed from here: put them back.
    const locks = await this.store.lockedPaths(this.projectId);
    const blocked = edits.filter((edit) => {
      const path = edit.kind === 'rename' ? edit.to : edit.path;
      return isLockedPath(path, locks) || isManagedPath(path);
    });
    if (blocked.length > 0) {
      const saved = await this.store.readFiles(this.projectId);
      for (const edit of blocked) {
        if (edit.kind === 'rename') continue;
        const content = saved.get(edit.path);
        if (content === undefined) await this.removeOut(edit.path);
        else await this.writeOut(edit.path, content);
      }
    }
    const allowed = edits.filter((edit) => !blocked.includes(edit));
    const blockedNote =
      blocked.length > 0
        ? `${blocked.map((edit) => (edit.kind === 'rename' ? edit.to : edit.path)).join(', ')} can't be changed from the terminal (locked by you in the Code view, or generated), so ${blocked.length === 1 ? 'it was' : 'they were'} put back.`
        : null;
    if (allowed.length === 0) {
      await this.setStatus({
        state: 'refused',
        message: blockedNote,
        paths: blocked.map((edit) => (edit.kind === 'rename' ? edit.to : edit.path)),
        diagnostics: [],
      });
      return;
    }

    const paths = allowed.map((edit) => (edit.kind === 'rename' ? edit.to : edit.path));
    const expected = Object.fromEntries(paths.map((path) => [path, expect[path] ?? null]));
    const result = await this.store.save(this.projectId, allowed, expected, summaryFor(allowed));
    if (result.ok || result.code !== 'CONFLICT') this.conflictStreak = 0;
    if (result.ok) {
      // The gate may change more than was sent (App.tsx follows site.json): bring those in too.
      for (const edit of allowed) {
        if (edit.kind === 'write') this.base.set(edit.path, sha(edit.content));
        if (edit.kind === 'delete') this.base.delete(edit.path);
      }
      await this.reconcile();
      await this.setStatus({
        state: 'saved',
        message: [`Saved ${describe(paths)}.`, blockedNote].filter(Boolean).join(' '),
        paths: result.paths,
        diagnostics: [],
      });
      return;
    }
    if (result.code === 'NOTHING_CHANGED') {
      for (const edit of allowed) {
        if (edit.kind === 'write') this.base.set(edit.path, sha(edit.content));
        if (edit.kind === 'delete') this.base.delete(edit.path);
      }
      await this.writeBase();
      return;
    }
    if (result.code === 'CONFLICT') {
      // Someone saved one of these files meanwhile: theirs wins, ours goes aside, the rest is tried again (a few
      // times: a conflict the folder can't settle stops here, with the reason).
      await this.reconcile();
      this.conflictStreak += 1;
      if (this.conflictStreak <= MAX_CONFLICT_RETRIES) {
        if (!this.closed) this.schedule();
        return;
      }
      await this.setStatus({
        state: 'conflict',
        message: [`Not saved: ${result.message}`, result.hint].filter(Boolean).join(' '),
        paths,
        diagnostics: [],
      });
      return;
    }
    if (result.code === 'BUSY') {
      await this.setStatus({
        state: 'busy',
        message: `${result.message} Your change is saved once it's done.`,
        paths,
        diagnostics: [],
      });
      if (!this.closed) this.schedule(BUSY_RETRY_MS);
      return;
    }
    await this.setStatus({
      state: 'refused',
      message: [`Not saved: ${result.message}`, result.hint, blockedNote].filter(Boolean).join(' '),
      paths,
      diagnostics: result.diagnostics,
    });
  }

  /** The project's files that belong in the folder. */
  private async syncedFiles(): Promise<Map<string, string>> {
    const files = await this.store.readFiles(this.projectId);
    return new Map([...files].filter(([path]) => isSyncedPath(path)));
  }

  /** The site's files in the folder: regular files only (never a symlink), hidden and tool folders skipped. */
  private async scanDisk(): Promise<{ files: Map<string, string>; tooLarge: string[] }> {
    const files = new Map<string, string>();
    const tooLarge: string[] = [];
    let seen = 0;
    const walk = async (dir: string): Promise<void> => {
      const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
      for (const entry of entries) {
        if (seen >= MAX_SCANNED_FILES) return;
        const full = join(dir, entry.name);
        if (entry.isDirectory()) {
          if (isScannedDir(entry.name)) await walk(full);
          continue;
        }
        if (!entry.isFile()) continue; // Symlinks, sockets: never read.
        const path = toProjectPath(this.folder, full);
        if (!path || !isSyncedPath(path)) continue;
        seen += 1;
        const stat = await lstat(full).catch(() => null);
        if (!stat?.isFile()) continue;
        if (stat.size > MAX_READ_BYTES) {
          tooLarge.push(path);
          continue;
        }
        const content = await readFile(full, 'utf8').catch(() => null);
        if (content !== null) files.set(path, content);
      }
    };
    await walk(this.folder);
    return { files, tooLarge };
  }

  /** Writes a file inside the folder, refusing any path (or symlinked folder) that would land outside it. */
  private async writeOut(path: string, content: string): Promise<void> {
    const full = await this.safeTarget(path);
    const existing = await lstat(full).catch(() => null);
    if (existing && !existing.isFile()) await rm(full, { recursive: true, force: true });
    await writeFile(full, content, 'utf8');
  }

  private async removeOut(path: string): Promise<void> {
    const full = await this.safeTarget(path, { create: false });
    if (!full) return;
    const existing = await lstat(full).catch(() => null);
    if (existing && !existing.isDirectory()) await unlink(full).catch(() => undefined);
  }

  private async keepAside(path: string, content: string): Promise<void> {
    const full = await this.safeTarget(`${CONFLICTS_DIR}/${path}`);
    await writeFile(full, content, 'utf8');
  }

  private async safeTarget(path: string): Promise<string>;
  private async safeTarget(path: string, options: { create: false }): Promise<string | null>;
  private async safeTarget(
    path: string,
    options: { create?: boolean } = {},
  ): Promise<string | null> {
    const full = insideFolder(this.folder, path);
    const parent = dirname(full);
    if (options.create === false) {
      const exists = await lstat(parent).catch(() => null);
      if (!exists) return null;
    } else {
      await mkdir(parent, { recursive: true });
    }
    // A folder inside may be a symlink a tool made: what it really points at must still be inside.
    const [realFolder, realParent] = await Promise.all([realpath(this.folder), realpath(parent)]);
    if (realParent !== realFolder && !realParent.startsWith(`${realFolder}/`)) {
      throw new Error(`${path} leaves the project folder.`);
    }
    return full;
  }

  private async readBase(): Promise<Map<string, string>> {
    try {
      const raw = JSON.parse(await readFile(join(this.folder, BASE_FILE), 'utf8')) as unknown;
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        return new Map(
          Object.entries(raw as Record<string, unknown>).filter(
            (entry): entry is [string, string] =>
              typeof entry[1] === 'string' && isSyncedPath(entry[0]),
          ),
        );
      }
    } catch {
      /* No base yet: the first open. */
    }
    return new Map();
  }

  private async writeBase(): Promise<void> {
    await writeFile(
      join(this.folder, BASE_FILE),
      JSON.stringify(
        Object.fromEntries([...this.base].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))),
        null,
        1,
      ),
      'utf8',
    );
  }

  private async setStatus(status: Omit<SyncStatus, 'at'>): Promise<void> {
    this.lastStatus = { ...status, at: (this.options.now?.() ?? new Date()).toISOString() };
    this.options.onStatus?.(this.lastStatus);
    await writeFile(join(this.folder, STATUS_FILE), statusText(this.lastStatus), 'utf8').catch(
      () => undefined,
    );
  }
}

function describe(paths: string[]): string {
  return paths.length <= 3
    ? paths.join(', ')
    : `${paths.slice(0, 3).join(', ')} and ${paths.length - 3} more`;
}

function summaryFor(edits: FileEdit[]): string {
  const names = [
    ...new Set(
      edits.map((edit) => (edit.kind === 'rename' ? edit.to : edit.path).split('/').pop() ?? ''),
    ),
  ];
  const verb = edits.every((edit) => edit.kind === 'delete') ? 'Deleted' : 'Edited';
  return `${verb} ${describe(names)} in the terminal`;
}

/** `.orngpages/last-save.md`: what the AI in the terminal reads after a change (AGENTS.md says so). */
export function statusText(status: SyncStatus): string {
  const lines = [
    '# Last save',
    '',
    `- Result: ${status.state}`,
    `- At: ${status.at ?? '-'}`,
    ...(status.message ? ['', status.message] : []),
  ];
  if (status.diagnostics.length > 0) {
    lines.push('', '## Problems', '');
    for (const d of status.diagnostics) {
      lines.push(
        `- ${d.file ?? '-'}${d.line ? `:${d.line}` : ''}${d.column ? `:${d.column}` : ''}: ${d.message}`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}
