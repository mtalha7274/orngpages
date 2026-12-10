import { execFile, spawn as spawnChild } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import {
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';
import { CodeStoreService, type FileEdit } from '../code/code-store.service';
import { AppConfigService } from '../config/app-config.service';
import { AgentRunEntity, ProjectEntity } from '../database/entities';
import { EditionInfo } from '../edition/ports';
import { ProjectFolderSync, type SyncSaveResult, type SyncStore } from './folder-sync';
import { TERMINAL_COOKIE, TerminalAccess } from './terminal-access';
import { locateProjectFolder, markProjectFolder, projectsRoot } from './terminal-paths';
import {
  originAllowed,
  proxyUpgrade,
  readCookie,
  refuseUpgrade,
  ttyBasePath,
  ttyProjectId,
} from './terminal-proxy';
import { terminalEnabled } from './terminal-enabled';
import { writeRulesFiles } from './terminal-rules';
import {
  type Spawner,
  type TerminalSession,
  TerminalSessions,
  TMUX_CONFIG,
  type TmuxControl,
} from './terminal-sessions';

/** Injection token for the process spawner (tests give a fake). */
export const TERMINAL_SPAWNER = Symbol('TERMINAL_SPAWNER');

export const nodeSpawner: Spawner = (command, args, options) =>
  spawnChild(command, args, {
    cwd: options.cwd,
    env: options.env,
    // Nothing is read from ttyd: a pipe nobody drains would stall it once full.
    stdio: 'ignore',
  });

/** Runs a short tmux command; its output, or a rejection. */
function runTmux(path: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(path, args, { timeout: 5000 }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });
}

/**
 * OS5 (2026-12-10): tmux keeps each project's shell running in the background. Looked for once; without it, the
 * shell ends when its tab closes, as before.
 */
export function nodeTmux(program = 'tmux'): TmuxControl {
  const configFile = join(tmpdir(), 'orngpages-terminal-tmux.conf');
  let found: Promise<string | null> | null = null;
  return {
    configFile,
    path: () =>
      (found ??= runTmux(program, ['-V']).then(
        () => {
          writeFileSync(configFile, TMUX_CONFIG, { mode: 0o600 });
          return program;
        },
        () => null,
      )),
    running: async (socket) => {
      const output = await runTmux(program, [
        '-L',
        socket,
        'list-panes',
        '-a',
        '-F',
        '#{pane_current_command}',
      ]).catch(() => '');
      return output.split('\n').filter(Boolean);
    },
    kill: async (socket) => {
      await runTmux(program, ['-L', socket, 'kill-server']).catch(() => undefined);
    },
  };
}

/** The builder's AI is working on the project: a terminal save waits for it, like an MCP client's. */
class ProjectBusyError extends Error {}

/** How often idle terminals are looked for. */
const SWEEP_MS = 60_000;
/** An open terminal's WebSocket checks the owner's session again this often (sign-out closes it). */
const RECHECK_MS = 60_000;

/**
 * OPEN-SOURCE-PLAN OS5.1 to OS5.3: the terminal's server side. Opens a project's folder (written out, watched, saved
 * through the build gate), starts its ttyd, and serves the WebSocket upgrades to it after checking the owner's
 * terminal cookie. The HTTP side of the proxy is `TerminalController`.
 */
@Injectable()
export class TerminalService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TerminalService.name);
  readonly sessions: TerminalSessions;
  private sweeper: NodeJS.Timeout | null = null;
  private readonly sockets = new Set<() => void>();

  constructor(
    private readonly config: AppConfigService,
    private readonly edition: EditionInfo,
    private readonly code: CodeStoreService,
    private readonly access: TerminalAccess,
    private readonly adapterHost: HttpAdapterHost,
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @InjectRepository(AgentRunEntity) private readonly runs: Repository<AgentRunEntity>,
    @Inject(TERMINAL_SPAWNER) spawner: Spawner,
  ) {
    const core = this.config.get('core');
    this.sessions = new TerminalSessions({
      spawn: spawner,
      config: {
        ttydPath: core.TERMINAL_TTYD_PATH,
        shell: core.TERMINAL_SHELL ?? process.env.SHELL ?? '/bin/bash',
        home: core.TERMINAL_HOME ?? process.env.HOME ?? homedir(),
        ownHome: core.TERMINAL_HOME !== undefined,
        idleMs: core.TERMINAL_IDLE_MINUTES * 60_000,
        basePath: ttyBasePath,
      },
      openFolder: (projectId) => this.openFolder(projectId),
      head: async (projectId) => (await this.code.head(projectId)).versionId,
      log: (message) => this.logger.log(message),
      tmux: nodeTmux(),
    });
  }

  get enabled(): boolean {
    return terminalEnabled(this.config, this.edition);
  }

  /** The folder a project is written to. */
  async folderFor(projectId: string): Promise<string> {
    const { slug } = await this.projects.findOneOrFail({
      where: { id: projectId },
      select: { id: true, slug: true },
    });
    return locateProjectFolder(
      projectsRoot(this.config.get('core').TERMINAL_PROJECTS_DIR),
      projectId,
      slug,
    );
  }

  start(projectId: string, userId: string): Promise<TerminalSession> {
    return this.sessions.start(projectId, userId);
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    this.sweeper = setInterval(() => void this.sessions.sweep(), SWEEP_MS);
    this.sweeper.unref();
    const server = this.adapterHost.httpAdapter?.getHttpServer() as
      | {
          on(
            event: 'upgrade',
            listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void,
          ): void;
        }
      | undefined;
    server?.on('upgrade', (req, socket, head) => void this.upgrade(req, socket, head));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.sweeper) clearInterval(this.sweeper);
    for (const close of this.sockets) close();
    await this.sessions.stopAll();
  }

  /**
   * A WebSocket upgrade for a terminal: from the dashboard's own origin, with a terminal cookie that still grants this
   * project, to a running terminal. Anything else is refused (the api serves no other WebSockets).
   */
  async upgrade(req: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> {
    socket.on('error', () => socket.destroy());
    const projectId = ttyProjectId(req.url);
    if (!projectId || !this.enabled) {
      refuseUpgrade(socket, 404, 'Not Found');
      return;
    }
    const { APP_URL, API_URL } = this.config.get('core');
    if (!originAllowed(req.headers.origin, [APP_URL, API_URL])) {
      refuseUpgrade(socket, 403, 'Forbidden');
      return;
    }
    const cookie = readCookie(req.headers.cookie, TERMINAL_COOKIE);
    const owner = await this.access.verify(cookie, projectId).catch(() => null);
    if (!owner) {
      refuseUpgrade(socket, 401, 'Unauthorized');
      return;
    }
    const session = this.sessions.get(projectId);
    if (!session || session.userId !== owner.userId) {
      refuseUpgrade(socket, 503, 'Service Unavailable');
      return;
    }
    const close = proxyUpgrade(req, socket, head, session, () => this.sessions.touch(projectId));
    this.sockets.add(close);
    // Signing out (or losing the project) ends an open terminal within a minute.
    const recheck = setInterval(() => {
      void (async () => {
        const still = await this.access.verify(cookie, projectId).catch(() => null);
        if (!still) close();
      })();
    }, RECHECK_MS);
    recheck.unref();
    socket.once('close', () => {
      clearInterval(recheck);
      this.sockets.delete(close);
    });
  }

  private async openFolder(projectId: string): Promise<ProjectFolderSync> {
    const folder = await this.folderFor(projectId);
    const sync = new ProjectFolderSync(projectId, folder, this.storeFor(), {
      log: (message) => this.logger.warn(message),
    });
    await sync.open();
    await markProjectFolder(folder, projectId);
    await writeRulesFiles(folder);
    return sync;
  }

  /** OS5.1: the folder saves as the owner's own outside AI (`EXTERNAL`, "Terminal" in history), like an MCP write. */
  private storeFor(): SyncStore {
    return {
      readFiles: (projectId) => this.code.readFiles(projectId),
      lockedPaths: async (projectId) =>
        (
          await this.projects.findOneOrFail({
            where: { id: projectId },
            select: { id: true, codeLockedPaths: true },
          })
        ).codeLockedPaths ?? [],
      save: (projectId, edits, expect, summary) => this.save(projectId, edits, expect, summary),
    };
  }

  private async save(
    projectId: string,
    edits: FileEdit[],
    expect: Record<string, string | null>,
    summary: string,
  ): Promise<SyncSaveResult> {
    const project = await this.projects.findOneOrFail({ where: { id: projectId } });
    const busy = async (manager?: EntityManager) => {
      const runs = manager ? manager.getRepository(AgentRunEntity) : this.runs;
      if ((await runs.count({ where: { projectId, status: 'RUNNING' } })) > 0) {
        throw new ProjectBusyError();
      }
    };
    const refused = {
      ok: false as const,
      code: 'BUSY' as const,
      message: "The builder's AI is working on this project right now.",
      diagnostics: [],
    };
    try {
      await busy();
      const result = await this.code.applyEdits(projectId, project.userId, edits, {
        source: 'EXTERNAL',
        userId: project.userId,
        summary,
        expect,
        external: { clientName: 'Terminal' },
        // Checked again with the project row locked, so a run that started meanwhile can't interleave.
        beforePersist: (manager) => busy(manager),
      });
      if (!result.ok) {
        return {
          ok: false,
          code: result.code,
          message: result.message,
          ...(result.hint ? { hint: result.hint } : {}),
          diagnostics: result.diagnostics,
        };
      }
      // O30, as for the Code view and MCP: site code written here is a finished first build.
      if (
        !project.firstBuildCompletedAt &&
        edits.some((edit) => edit.kind === 'write' && edit.path.startsWith('src/'))
      ) {
        await this.code.markFirstBuildDone(projectId);
      }
      return { ok: true, versionId: result.versionId, paths: result.paths };
    } catch (error) {
      if (error instanceof ProjectBusyError) return refused;
      throw error;
    }
  }
}
