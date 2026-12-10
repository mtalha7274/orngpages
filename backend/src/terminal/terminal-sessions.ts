import { randomBytes } from 'node:crypto';
import { createServer, connect } from 'node:net';
import type { Readable } from 'node:stream';
import type { ProjectFolderSync, SyncStatus } from './folder-sync';

/** The bit of a child process the sessions use (a fake in tests). */
export interface SpawnedProcess {
  readonly pid?: number;
  readonly stderr?: Readable | null;
  kill(signal?: NodeJS.Signals): boolean;
  once(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this;
  once(event: 'error', listener: (error: Error) => void): this;
  on(event: 'error', listener: (error: Error) => void): this;
}

export type Spawner = (
  command: string,
  args: string[],
  options: { cwd: string; env: Record<string, string> },
) => SpawnedProcess;

export interface TerminalSessionsConfig {
  ttydPath: string;
  shell: string;
  /** The shell's HOME. */
  home: string;
  /** Whether HOME is our own (the Docker volume): then npm's global installs go there too. */
  ownHome: boolean;
  idleMs: number;
  /** The proxy's path for a project: ttyd serves under it (`--base-path`). */
  basePath: (projectId: string) => string;
}

export interface TerminalSessionsDeps {
  spawn: Spawner;
  config: TerminalSessionsConfig;
  /** Writes the folder (and the rules files) and starts its watcher. */
  openFolder: (projectId: string, userId: string) => Promise<ProjectFolderSync>;
  /** The project's current code version, polled to pull other writers' saves into the folder. */
  head: (projectId: string) => Promise<string | null>;
  findPort?: () => Promise<number>;
  waitForPort?: (port: number, child: SpawnedProcess, timeoutMs: number) => Promise<void>;
  now?: () => number;
  log?: (message: string) => void;
  /** How often other writers' saves are looked for (ms). */
  pollMs?: number;
  /** The process env the shell's allowlist is taken from. */
  env?: NodeJS.ProcessEnv;
  /** tmux, which keeps the shell running with no browser attached. Absent: the shell ends with its connection. */
  tmux?: TmuxControl;
}

/**
 * OS5 (2026-12-10): the shell runs inside tmux, one server per project, so it keeps working in the background: a
 * hidden or closed tab, a reload or a dropped connection detaches it, and opening the terminal again reattaches to the
 * same session. Only Stop (or idle with nothing running) ends it; the app restarting or updating doesn't: the session
 * is made apart from ttyd (`ensure`), in Docker by the terminal container, which updates don't replace.
 */
export interface TmuxControl {
  /** The tmux program, or null when it isn't installed. */
  path(): Promise<string | null>;
  /** Its config file (no status bar; the browser's terminal keeps the scrollback). */
  configFile: string;
  /** The programs in a project's panes (command names); [] when its tmux isn't running. */
  running(socket: string): Promise<string[]>;
  /** Ends a project's tmux server and everything running in it. */
  kill(socket: string): Promise<void>;
  /** Makes the project's session (its shell in the folder) unless it runs already. */
  ensure(socket: string, shell: TmuxShell): Promise<void>;
  /** The projects whose tmux runs now (after a restart, to pick their terminals up again). */
  live(): Promise<string[]>;
}

/** What a project's tmux session runs: its login shell in the folder, with the shell's environment. */
export interface TmuxShell {
  folder: string;
  command: string[];
  env: Record<string, string>;
  configFile: string;
}

/** tmux's config for the terminal: the browser's terminal keeps the scrollback and draws everything else. */
export const TMUX_CONFIG = [
  'set -g status off',
  'set -g mouse off',
  'set -g escape-time 0',
  'set -g history-limit 50000',
  'set -g default-terminal "xterm-256color"',
  // No alternate screen: lines scrolled off stay in the browser terminal's own scrollback, as without tmux.
  "set -ga terminal-overrides ',xterm*:smcup@:rmcup@'",
  "set -ga terminal-overrides ',xterm-256color:Tc'",
  '',
].join('\n');

/** A project's tmux server (`tmux -L <socket>`). */
export function tmuxSocket(projectId: string): string {
  return `orngpages-${projectId}`;
}

/** The one session in a project's tmux server. */
export const TMUX_SESSION = 'main';

/** The project a tmux socket belongs to, or null for any other name. */
export function socketProject(name: string): string | null {
  return (
    /^orngpages-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(name)?.[1] ??
    null
  );
}

/** Shells: a pane running only one of these is waiting for input, so its terminal may stop when idle. */
const SHELLS = new Set(['bash', 'sh', 'zsh', 'fish', 'dash', 'ksh', 'tmux']);

export interface TerminalSession {
  projectId: string;
  userId: string;
  port: number;
  /** ttyd's basic-auth credential, `user:password` in base64: only our proxy sends it. */
  authorization: string;
  folder: string;
  startedAt: number;
  lastActivity: number;
  sync: ProjectFolderSync;
}

interface Running extends TerminalSession {
  child: SpawnedProcess;
  /** The tmux session's shell, when the shell runs in tmux. */
  tmux: TmuxShell | null;
  poll: NodeJS.Timeout | null;
  head: string | null;
  stopping: boolean;
}

/** Why a terminal couldn't start, with what to tell the owner. */
export class TerminalStartError extends Error {
  constructor(
    readonly code: 'TTYD_MISSING' | 'TTYD_FAILED' | 'TOO_MANY',
    message: string,
  ) {
    super(message);
  }
}

/** At most this many terminals run at once (one owner; each holds a shell and, often, an AI CLI). */
export const MAX_SESSIONS = 5;
const START_TIMEOUT_MS = 8000;

/** Variables the shell may see from the app's environment; everything else (database URLs, keys, secrets) stays out. */
const ENV_ALLOWLIST = [
  'PATH',
  // Where tmux keeps its sockets (Docker: on the terminal volume, shared with the terminal container).
  'TMUX_TMPDIR',
  'USER',
  'LOGNAME',
  'LANG',
  'LANGUAGE',
  'TZ',
  'TMPDIR',
  'SSH_AUTH_SOCK',
  'XDG_CONFIG_HOME',
  'XDG_DATA_HOME',
  'XDG_CACHE_HOME',
  'XDG_STATE_HOME',
  'XDG_RUNTIME_DIR',
];

/** OS5.2: the shell's environment: an allowlist of the app's, never its secrets. */
export function shellEnv(
  source: NodeJS.ProcessEnv,
  config: Pick<TerminalSessionsConfig, 'home' | 'shell' | 'ownHome'>,
  projectId: string,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of ENV_ALLOWLIST) {
    const value = source[key];
    if (typeof value === 'string') env[key] = value;
  }
  for (const [key, value] of Object.entries(source)) {
    if (/^LC_[A-Z]+$/.test(key) && typeof value === 'string') env[key] = value;
  }
  // A UTF-8 locale when none is set (the Docker image has none): programs print symbols, not `?` or `_`.
  if (![env.LC_ALL, env.LC_CTYPE, env.LANG].some((value) => /utf-?8/i.test(value ?? ''))) {
    env.LANG = 'C.UTF-8';
  }
  env.HOME = config.home;
  env.SHELL = config.shell;
  env.TERM = 'xterm-256color';
  env.COLORTERM = 'truecolor';
  env.ORNGPAGES_PROJECT_ID = projectId;
  if (config.ownHome) {
    // OS5.3: in Docker, `npm i -g @anthropic-ai/claude-code` goes to the volume and survives updates.
    env.NPM_CONFIG_PREFIX = `${config.home}/.npm-global`;
    env.PATH = `${config.home}/.npm-global/bin:${config.home}/.local/bin:${env.PATH ?? '/usr/local/bin:/usr/bin:/bin'}`;
  }
  return env;
}

/** ttyd's command line: loopback only, its own credential, writable, served under our proxy's path. */
/** The terminal's colors: near-black, matching the panel around it. */
export const TERMINAL_THEME = {
  background: '#0a0a0a',
  foreground: '#e5e5e5',
  cursor: '#e5e5e5',
  cursorAccent: '#0a0a0a',
  selectionBackground: '#3f3f46',
};

export function ttydArgs(options: {
  port: number;
  credential: string;
  basePath: string;
  /** What ttyd runs for each connection. */
  command: string[];
}): string[] {
  return [
    '--interface',
    '127.0.0.1',
    '--port',
    String(options.port),
    '--base-path',
    options.basePath,
    '--credential',
    options.credential,
    '--writable',
    '--ping-interval',
    '30',
    '--client-option',
    'disableLeaveAlert=true',
    '--client-option',
    'titleFixed=Terminal',
    // Always dark, whatever the dashboard's theme: a terminal's programs (Claude Code, Codex) pick colors for one.
    '--client-option',
    `theme=${JSON.stringify(TERMINAL_THEME)}`,
    ...options.command,
  ];
}

/** The command ttyd runs: attached to the project's tmux session (made beforehand, `ensure`), or the bare shell. */
export function terminalCommand(
  shell: string,
  projectId: string,
  tmuxPath: string | null,
): string[] {
  if (!tmuxPath) return [shell, '-l'];
  return [
    tmuxPath,
    // UTF-8 whatever the locale: without it, tmux shows every non-ASCII character (Claude Code's ⏺ ⎿ ❯) as `_`.
    '-u',
    '-L',
    tmuxSocket(projectId),
    'attach-session',
    '-t',
    TMUX_SESSION,
  ];
}

/** A free loopback port (asked of the OS, then released for ttyd to take). */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error('No free port.'))));
    });
  });
}

/** Resolves once something accepts connections on the port; rejects if the child exits first or time runs out. */
export function waitForPort(port: number, child: SpawnedProcess, timeoutMs: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };
    const timer = setTimeout(() => finish(new Error('ttyd did not start in time.')), timeoutMs);
    child.once('exit', (code) => finish(new Error(`ttyd stopped (exit ${code ?? 'signal'}).`)));
    child.once('error', (error) => finish(error));
    const attempt = () => {
      if (done) return;
      const socket = connect({ host: '127.0.0.1', port });
      socket.once('connect', () => {
        socket.destroy();
        finish();
      });
      socket.once('error', () => {
        socket.destroy();
        setTimeout(attempt, 100);
      });
    };
    attempt();
  });
}

/**
 * OPEN-SOURCE-PLAN OS5.2: one ttyd per project, started in its folder on loopback with a random port and its own
 * credential, reachable only through our proxy (`TerminalProxy`). Stopped when idle for `idleMs` (no traffic and
 * nothing but a shell running), on Stop, and when the app shuts down. The folder's sync runs while the terminal does.
 */
export class TerminalSessions {
  private readonly sessions = new Map<string, Running>();
  private readonly starting = new Map<string, Promise<TerminalSession>>();

  constructor(private readonly deps: TerminalSessionsDeps) {}

  get tmux(): TmuxControl | null {
    return this.deps.tmux ?? null;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  get(projectId: string): TerminalSession | null {
    return this.sessions.get(projectId) ?? null;
  }

  /** Any traffic through the proxy keeps the terminal alive. */
  touch(projectId: string): void {
    const session = this.sessions.get(projectId);
    if (session) session.lastActivity = this.now();
  }

  status(projectId: string): SyncStatus | null {
    return this.sessions.get(projectId)?.sync.status ?? null;
  }

  /** The running terminal, or a new one. Concurrent calls for a project share one start. */
  async start(projectId: string, userId: string): Promise<TerminalSession> {
    const running = this.sessions.get(projectId);
    if (running && !running.stopping) {
      running.lastActivity = this.now();
      // Its shell may have been exited: a new one for the next connection.
      await this.ensureShell(projectId);
      return running;
    }
    const pending = this.starting.get(projectId);
    if (pending) return pending;
    const started = this.launch(projectId, userId).finally(() => this.starting.delete(projectId));
    this.starting.set(projectId, started);
    return started;
  }

  private async launch(projectId: string, userId: string): Promise<TerminalSession> {
    if (this.sessions.size + this.starting.size >= MAX_SESSIONS) {
      throw new TerminalStartError(
        'TOO_MANY',
        `${MAX_SESSIONS} terminals are open already. Close one (or wait for an idle one to stop) and try again.`,
      );
    }
    const { config } = this.deps;
    const sync = await this.deps.openFolder(projectId, userId);
    const port = await (this.deps.findPort ?? freePort)();
    const credential = `terminal:${randomBytes(24).toString('base64url')}`;
    const tmuxPath = (await this.deps.tmux?.path().catch(() => null)) ?? null;
    if (this.deps.tmux && !tmuxPath) {
      this.deps.log?.(
        `terminal.no_tmux projectId=${projectId}: the shell ends when its tab closes (install tmux)`,
      );
    }
    const env = shellEnv(this.deps.env ?? process.env, config, projectId);
    const tmux: TmuxShell | null =
      tmuxPath && this.deps.tmux
        ? {
            folder: sync.folder,
            command: [config.shell, '-l'],
            env,
            configFile: this.deps.tmux.configFile,
          }
        : null;
    let child: SpawnedProcess;
    try {
      if (tmux) await this.deps.tmux!.ensure(tmuxSocket(projectId), tmux);
      child = this.deps.spawn(
        config.ttydPath,
        ttydArgs({
          port,
          credential,
          basePath: config.basePath(projectId),
          command: terminalCommand(config.shell, projectId, tmux ? tmuxPath : null),
        }),
        { cwd: sync.folder, env },
      );
    } catch (error) {
      await sync.close();
      throw startError(error);
    }
    // A child's 'error' with no listener would take the app down; `waitForPort` hears the first one.
    child.on('error', (error) =>
      this.deps.log?.(`terminal.error projectId=${projectId}: ${error.message}`),
    );
    try {
      await (this.deps.waitForPort ?? waitForPort)(port, child, START_TIMEOUT_MS);
    } catch (error) {
      child.kill('SIGTERM');
      await sync.close();
      throw startError(error);
    }
    const now = this.now();
    const session: Running = {
      projectId,
      userId,
      port,
      authorization: `Basic ${Buffer.from(credential).toString('base64')}`,
      folder: sync.folder,
      startedAt: now,
      lastActivity: now,
      sync,
      child,
      tmux,
      poll: null,
      head: await this.deps.head(projectId).catch(() => null),
      stopping: false,
    };
    child.once('exit', (code, signal) => {
      this.deps.log?.(
        `terminal.exit projectId=${projectId} code=${code ?? '-'} signal=${signal ?? '-'}`,
      );
      void this.cleanUp(session);
    });
    session.poll = setInterval(() => void this.pollHead(session), this.deps.pollMs ?? 2000);
    session.poll.unref?.();
    this.sessions.set(projectId, session);
    this.deps.log?.(`terminal.start projectId=${projectId} port=${port}`);
    return session;
  }

  private async pollHead(session: Running): Promise<void> {
    if (session.stopping) return;
    const head = await this.deps.head(session.projectId).catch(() => session.head);
    if (head !== session.head) {
      session.head = head;
      await session.sync.pull();
    }
  }

  /**
   * Makes the project's tmux session again if its shell was exited, before a connection attaches to it. Never
   * throws: the connection then shows tmux's own message.
   */
  async ensureShell(projectId: string): Promise<void> {
    const session = this.sessions.get(projectId);
    if (!session?.tmux || !this.deps.tmux) return;
    await this.deps.tmux.ensure(tmuxSocket(projectId), session.tmux).catch((error: unknown) => {
      this.deps.log?.(
        `terminal.tmux_failed projectId=${projectId} ${error instanceof Error ? error.message : String(error)}`,
      );
    });
  }

  /** Stops a project's terminal (its folder stays). On shutdown, what runs in its tmux keeps running. */
  async stop(projectId: string, reason = 'stop'): Promise<boolean> {
    const session = this.sessions.get(projectId);
    if (!session) return false;
    this.deps.log?.(`terminal.stop projectId=${projectId} reason=${reason}`);
    session.stopping = true;
    session.child.kill('SIGTERM');
    // ttyd hangs up its shell on SIGTERM; one that doesn't stop is killed.
    const force = setTimeout(() => session.child.kill('SIGKILL'), 3000);
    force.unref?.();
    session.child.once('exit', () => clearTimeout(force));
    await this.cleanUp(session);
    // What runs in the shell ends with Stop and idle (nothing but a shell), never with the app's shutdown: the
    // next start picks it up again (`TerminalService` at boot).
    if (reason !== 'shutdown') {
      await this.deps.tmux?.kill(tmuxSocket(projectId)).catch(() => undefined);
    }
    return true;
  }

  /**
   * Stops every terminal idle for longer than `idleMs`: no traffic, and nothing but a shell running in it. One
   * running a program (Claude Code or Codex working with no tab open) keeps going, its folder still saved.
   */
  async sweep(): Promise<string[]> {
    const cutoff = this.now() - this.deps.config.idleMs;
    const quiet = [...this.sessions.values()].filter((session) => session.lastActivity < cutoff);
    const busy = await Promise.all(quiet.map((session) => this.busy(session.projectId)));
    const idle = quiet.filter((session, index) => {
      if (busy[index]) session.lastActivity = this.now();
      return !busy[index];
    });
    await Promise.all(idle.map((session) => this.stop(session.projectId, 'idle')));
    return idle.map((session) => session.projectId);
  }

  /** Whether a program other than a shell runs in the project's tmux. */
  private async busy(projectId: string): Promise<boolean> {
    if (!this.deps.tmux) return false;
    const running = await this.deps.tmux.running(tmuxSocket(projectId)).catch(() => []);
    return running.some((command) => !SHELLS.has(command.replace(/^-/, '')));
  }

  async stopAll(): Promise<void> {
    await Promise.all(
      [...this.sessions.keys()].map((projectId) => this.stop(projectId, 'shutdown')),
    );
  }

  private async cleanUp(session: Running): Promise<void> {
    session.stopping = true;
    if (session.poll) clearInterval(session.poll);
    session.poll = null;
    if (this.sessions.get(session.projectId) === session) this.sessions.delete(session.projectId);
    // Saves what was written just before it stopped.
    await session.sync.scanNow().catch(() => undefined);
    await session.sync.close();
  }
}

function startError(error: unknown): TerminalStartError {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === 'ENOENT') {
    return new TerminalStartError(
      'TTYD_MISSING',
      "ttyd isn't installed on the machine the app runs on (brew install ttyd, or apt install ttyd).",
    );
  }
  return new TerminalStartError(
    'TTYD_FAILED',
    `The terminal didn't start: ${error instanceof Error ? error.message : String(error)}`,
  );
}
