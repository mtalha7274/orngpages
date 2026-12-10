import { execFile, spawn as spawnChild } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { connect } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
import { MCP_SCOPE_IDS } from '@repo/shared/mcp';
import { type EntityManager, IsNull, type Repository } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { CodeStoreService, type FileEdit } from '../code/code-store.service';
import { AppConfigService } from '../config/app-config.service';
import {
  AgentRunEntity,
  McpClientEntity,
  McpGrantEntity,
  McpTokenEntity,
  ProjectEntity,
} from '../database/entities';
import { hashToken, newToken } from '../mcp/oauth/tokens';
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
import { TERMINAL_CLIENT_ID, TERMINAL_TOKEN_TTL_MS, writeTerminalMcp } from './terminal-mcp';
import {
  type Spawner,
  type TerminalSession,
  TerminalSessions,
  socketProject,
  TMUX_CONFIG,
  TMUX_SESSION,
  type TmuxControl,
  type TmuxShell,
  tmuxSocket,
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
function runTmux(
  path: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(path, args, { timeout: 5000, env }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });
}

/** Where tmux keeps its sockets (`$TMUX_TMPDIR/tmux-<uid>/`, as tmux does). */
export function tmuxSocketDir(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.TMUX_TMPDIR || '/tmp', `tmux-${process.getuid?.() ?? 0}`);
}

/**
 * Asks the terminal container to make a session (`backend/terminal-host.mjs`): one JSON line each way over its Unix
 * socket on the shared volume. Its tmux, and so the shell, lives there, so restarting or updating the api keeps it.
 */
export function askTerminalHost(
  hostSocket: string,
  request: object,
  timeoutMs = 10_000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = connect(hostSocket);
    let reply = '';
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error('The terminal container did not answer.'));
    }, timeoutMs);
    socket.setEncoding('utf8');
    socket.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on('data', (chunk: string) => {
      reply += chunk;
      if (!reply.includes('\n')) return;
      clearTimeout(timer);
      socket.end();
      try {
        const answer = JSON.parse(reply.slice(0, reply.indexOf('\n'))) as {
          ok?: boolean;
          error?: string;
        };
        if (answer.ok) resolve();
        else reject(new Error(answer.error ?? 'The terminal container refused.'));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    socket.write(`${JSON.stringify(request)}\n`);
  });
}

/**
 * OS5 (2026-12-10): tmux keeps each project's shell running in the background. Looked for once; without it, the
 * shell ends when its tab closes, as before. With `hostSocket` (Docker: the terminal container), sessions are made
 * there; else here, by a tmux server that outlives the app's process.
 */
export function nodeTmux(
  options: { program?: string; hostSocket?: string; log?: (message: string) => void } = {},
): TmuxControl {
  const program = options.program ?? 'tmux';
  const configFile = join(process.env.TMUX_TMPDIR || tmpdir(), 'orngpages-terminal-tmux.conf');
  let found: Promise<string | null> | null = null;
  const has = (socket: string) =>
    runTmux(program, ['-L', socket, 'has-session', '-t', TMUX_SESSION]).then(
      () => true,
      () => false,
    );
  const ensureHere = async (socket: string, shell: TmuxShell) => {
    if (await has(socket)) return;
    await runTmux(
      program,
      [
        '-u',
        '-L',
        socket,
        '-f',
        shell.configFile,
        'new-session',
        '-d',
        '-s',
        TMUX_SESSION,
        '-c',
        shell.folder,
        ...shell.command,
      ],
      shell.env,
    ).catch(async (error: unknown) => {
      // Made meanwhile by another start: fine.
      if (!(await has(socket))) throw error;
    });
  };
  return {
    configFile,
    path: () =>
      (found ??= runTmux(program, ['-V']).then(
        () => {
          mkdirSync(dirname(configFile), { recursive: true, mode: 0o700 });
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
    ensure: async (socket, shell) => {
      if (options.hostSocket) {
        try {
          await askTerminalHost(options.hostSocket, { socket, ...shell });
          return;
        } catch (error) {
          // The terminal container isn't there (an older compose file): the shell runs here instead.
          options.log?.(
            `terminal.host_unavailable ${error instanceof Error ? error.message : String(error)}: tmux runs in the api`,
          );
        }
      }
      await ensureHere(socket, shell);
    },
    live: async () => {
      const names = await readdir(tmuxSocketDir()).catch(() => [] as string[]);
      const projects = names.map(socketProject).filter((id): id is string => id !== null);
      const alive = await Promise.all(projects.map((id) => has(tmuxSocket(id))));
      return projects.filter((_, index) => alive[index]);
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
      openFolder: (projectId, userId) => this.openFolder(projectId, userId),
      head: async (projectId) => (await this.code.head(projectId)).versionId,
      log: (message) => this.logger.log(message),
      tmux: nodeTmux({
        hostSocket: core.TERMINAL_TMUX_HOST,
        log: (message) => this.logger.warn(message),
      }),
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
    // A shell (Claude Code, say) still working in the folder from before keeps it where it is.
    const tmux = this.sessions.tmux;
    const inUse =
      tmux !== null &&
      (await tmux.running(tmuxSocket(projectId)).catch(() => [] as string[])).length > 0;
    return locateProjectFolder(
      projectsRoot(this.config.get('core').TERMINAL_PROJECTS_DIR),
      projectId,
      slug,
      { move: !inUse },
    );
  }

  start(projectId: string, userId: string): Promise<TerminalSession> {
    return this.sessions.start(projectId, userId);
  }

  /**
   * OS5 (2026-12-10): after a restart or an update, terminals whose tmux still runs (Claude Code working, say) start
   * again by themselves, so their folders keep saving with no tab open. A project that's gone has its tmux ended.
   */
  private async resume(): Promise<void> {
    const tmux = this.sessions.tmux;
    if (!tmux || !(await tmux.path().catch(() => null))) return;
    const live = await tmux.live().catch(() => [] as string[]);
    await Promise.all(live.map((projectId) => this.resumeOne(projectId)));
  }

  private async resumeOne(projectId: string): Promise<void> {
    const tmux = this.sessions.tmux!;
    try {
      const project = await this.projects.findOne({
        where: { id: projectId },
        select: { id: true, userId: true, deletedAt: true },
      });
      if (!project || project.deletedAt) {
        await tmux.kill(tmuxSocket(projectId));
        return;
      }
      await this.sessions.start(projectId, project.userId);
      this.logger.log(`terminal.resumed projectId=${projectId}`);
    } catch (error) {
      this.logger.warn(
        `terminal.resume_failed projectId=${projectId} ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  onApplicationBootstrap(): void {
    if (!this.enabled) return;
    this.sweeper = setInterval(() => void this.sessions.sweep(), SWEEP_MS);
    this.sweeper.unref();
    void this.resume();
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
    // A shell that was exited is made again before ttyd attaches the connection to it.
    await this.sessions.ensureShell(projectId);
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

  private async openFolder(projectId: string, userId: string): Promise<ProjectFolderSync> {
    const folder = await this.folderFor(projectId);
    const sync = new ProjectFolderSync(projectId, folder, this.storeFor(), {
      log: (message) => this.logger.warn(message),
    });
    await sync.open();
    await markProjectFolder(folder, projectId);
    const mcp = await this.connectMcp(folder, userId).catch((error: unknown) => {
      this.logger.warn(
        `terminal.mcp_failed projectId=${projectId} ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    });
    await writeRulesFiles(folder, { mcp });
    return sync;
  }

  /**
   * OS5 (2026-12-10): connects the terminal's Claude Code and Codex to this install's MCP server (`terminal-mcp.ts`).
   * Only with the MCP server on and the terminal's own HOME (Docker); false when it isn't connected.
   */
  private async connectMcp(folder: string, userId: string): Promise<boolean> {
    const core = this.config.get('core');
    if (!core.MCP_SERVER_ENABLED || core.TERMINAL_HOME === undefined) return false;
    await writeTerminalMcp({
      home: core.TERMINAL_HOME,
      folder,
      // The api itself, as the shell reaches it (Docker: from the terminal container).
      url: core.TERMINAL_MCP_URL ?? `http://127.0.0.1:${core.API_PORT}/mcp`,
      token: await this.terminalMcpToken(userId),
    });
    return true;
  }

  /**
   * A new token for the owner's "Terminal" connection: every permission, every project (the terminal is theirs, on
   * their own install). The connection is made on first use and again if they removed it in Connected apps.
   */
  private terminalMcpToken(userId: string): Promise<string> {
    return this.projects.manager.transaction(async (manager) => {
      const clients = manager.getRepository(McpClientEntity);
      await clients
        .createQueryBuilder()
        .insert()
        .values({
          id: uuidv7(),
          clientId: TERMINAL_CLIENT_ID,
          kind: 'dcr',
          name: 'Terminal',
          logoUri: null,
          clientUri: null,
          redirectUris: [],
          metadataFetchedAt: null,
          lastUsedAt: null,
        })
        .orIgnore()
        .execute();
      const client = await clients.findOneByOrFail({ clientId: TERMINAL_CLIENT_ID });
      const grants = manager.getRepository(McpGrantEntity);
      const grant =
        (await grants.findOne({
          where: { userId, clientId: client.id, revokedAt: IsNull() },
          order: { createdAt: 'DESC' },
        })) ??
        (await grants.save(
          grants.create({
            userId,
            clientId: client.id,
            scopes: [...MCP_SCOPE_IDS],
            allProjects: true,
            lastUsedAt: null,
            revokedAt: null,
          }),
        ));
      const token = newToken('access');
      await manager.getRepository(McpTokenEntity).insert({
        id: uuidv7(),
        grantId: grant.id,
        kind: 'access',
        tokenHash: hashToken(token),
        familyId: uuidv7(),
        expiresAt: new Date(Date.now() + TERMINAL_TOKEN_TTL_MS),
        usedAt: null,
        revokedAt: null,
      });
      return token;
    });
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
