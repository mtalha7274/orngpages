import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectFolderSync } from './folder-sync';
import {
  MAX_SESSIONS,
  shellEnv,
  type SpawnedProcess,
  type Spawner,
  terminalCommand,
  TerminalSessions,
  TerminalStartError,
  type TmuxControl,
  tmuxSocket,
  socketProject,
  type TmuxShell,
} from './terminal-sessions';

class FakeChild extends EventEmitter implements SpawnedProcess {
  readonly pid = 4242;
  readonly stderr = null;
  signals: (NodeJS.Signals | undefined)[] = [];

  kill(signal?: NodeJS.Signals): boolean {
    this.signals.push(signal);
    // ttyd exits on SIGTERM.
    queueMicrotask(() => this.emit('exit', null, signal ?? 'SIGTERM'));
    return true;
  }
}

function fakeSync(projectId: string) {
  return {
    folder: `/projects/${projectId}`,
    status: { state: 'idle', at: null, message: null, paths: [], diagnostics: [] },
    scanNow: vi.fn<() => Promise<void>>(() => Promise.resolve()),
    pull: vi.fn<() => Promise<void>>(() => Promise.resolve()),
    close: vi.fn<() => Promise<void>>(() => Promise.resolve()),
  } as unknown as ProjectFolderSync & {
    scanNow: ReturnType<typeof vi.fn>;
    pull: ReturnType<typeof vi.fn>;
    close: ReturnType<typeof vi.fn>;
  };
}

function setup(
  options: { spawn?: Spawner; waitFails?: Error; head?: () => string; tmux?: TmuxControl } = {},
) {
  let clock = 1_000_000;
  const children: FakeChild[] = [];
  const calls: { command: string; args: string[]; cwd: string; env: Record<string, string> }[] = [];
  const syncs = new Map<string, ReturnType<typeof fakeSync>>();
  let port = 41000;
  const spawn: Spawner =
    options.spawn ??
    ((command, args, opts) => {
      calls.push({ command, args, cwd: opts.cwd, env: opts.env });
      const child = new FakeChild();
      children.push(child);
      return child;
    });
  const sessions = new TerminalSessions({
    spawn,
    config: {
      ttydPath: '/usr/bin/ttyd',
      shell: '/bin/zsh',
      home: '/home/owner',
      ownHome: false,
      idleMs: 30 * 60_000,
      basePath: (projectId) => `/api/v1/projects/${projectId}/terminal/tty`,
    },
    openFolder: (projectId) => {
      const sync = fakeSync(projectId);
      syncs.set(projectId, sync);
      return Promise.resolve(sync);
    },
    head: () => Promise.resolve(options.head?.() ?? 'v1'),
    findPort: () => Promise.resolve((port += 1)),
    waitForPort: () => (options.waitFails ? Promise.reject(options.waitFails) : Promise.resolve()),
    now: () => clock,
    pollMs: 60_000,
    tmux: options.tmux,
    env: {
      PATH: '/usr/bin',
      USER: 'owner',
      LANG: 'en_US.UTF-8',
      LC_ALL: 'en_US.UTF-8',
      DATABASE_URL: 'postgres://secret',
      JWT_ACCESS_SECRET: 'x'.repeat(40),
      AI_API_KEY: 'sk-secret',
    },
  });
  return { sessions, children, calls, syncs, advance: (ms: number) => (clock += ms) };
}

const P1 = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a51';
const P2 = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a52';

function fakeTmux() {
  const running = new Map<string, string[]>();
  const killed: string[] = [];
  const ensured: Array<{ socket: string; shell: TmuxShell }> = [];
  const tmux: TmuxControl = {
    path: () => Promise.resolve('/usr/bin/tmux'),
    configFile: '/tmp/tmux.conf',
    running: (socket) => Promise.resolve(running.get(socket) ?? []),
    kill: (socket) => {
      killed.push(socket);
      return Promise.resolve();
    },
    ensure: (socket, shell) => {
      ensured.push({ socket, shell });
      return Promise.resolve();
    },
    live: () => Promise.resolve([]),
  };
  return { tmux, running, killed, ensured };
}

describe('TerminalSessions (OS5.2)', () => {
  it('starts ttyd on loopback with its own credential, in the folder, under the proxy path', async () => {
    const { sessions, calls } = setup();
    const session = await sessions.start(P1, 'owner-1');
    expect(calls).toHaveLength(1);
    const { command, args, cwd } = calls[0]!;
    expect(command).toBe('/usr/bin/ttyd');
    expect(cwd).toBe(`/projects/${P1}`);
    expect(args.slice(0, 4)).toEqual(['--interface', '127.0.0.1', '--port', String(session.port)]);
    expect(args).toContain('--writable');
    expect(args[args.indexOf('--base-path') + 1]).toBe(`/api/v1/projects/${P1}/terminal/tty`);
    const credential = args[args.indexOf('--credential') + 1]!;
    expect(credential).toMatch(/^terminal:[\w-]{30,}$/);
    expect(session.authorization).toBe(`Basic ${Buffer.from(credential).toString('base64')}`);
    expect(args.slice(-2)).toEqual(['/bin/zsh', '-l']);
  });

  it("gives the shell an allowlist of the app's environment, never its secrets", async () => {
    const { sessions, calls } = setup();
    await sessions.start(P1, 'owner-1');
    const { env } = calls[0]!;
    expect(env.DATABASE_URL).toBeUndefined();
    expect(env.JWT_ACCESS_SECRET).toBeUndefined();
    expect(env.AI_API_KEY).toBeUndefined();
    expect(env).toMatchObject({
      PATH: '/usr/bin',
      HOME: '/home/owner',
      SHELL: '/bin/zsh',
      LC_ALL: 'en_US.UTF-8',
      ORNGPAGES_PROJECT_ID: P1,
    });
    expect(env.NPM_CONFIG_PREFIX).toBeUndefined();
  });

  it('puts npm global installs in its own HOME (Docker)', () => {
    const env = shellEnv(
      { PATH: '/usr/bin' },
      { home: '/data/home', shell: '/bin/bash', ownHome: true },
      P1,
    );
    expect(env.NPM_CONFIG_PREFIX).toBe('/data/home/.npm-global');
    expect(env.PATH).toBe('/data/home/.npm-global/bin:/data/home/.local/bin:/usr/bin');
  });

  it('reuses a running terminal, and concurrent starts share one process', async () => {
    const { sessions, calls } = setup();
    const [a, b] = await Promise.all([sessions.start(P1, 'o'), sessions.start(P1, 'o')]);
    expect(a).toBe(b);
    await sessions.start(P1, 'o');
    expect(calls).toHaveLength(1);
  });

  it('stops terminals idle past the limit (killing ttyd) and keeps active ones', async () => {
    const { sessions, children, syncs, advance } = setup();
    await sessions.start(P1, 'o');
    await sessions.start(P2, 'o');
    advance(20 * 60_000);
    sessions.touch(P2);
    advance(15 * 60_000);
    expect(await sessions.sweep()).toEqual([P1]);
    expect(children[0]!.signals).toEqual(['SIGTERM']);
    expect(children[1]!.signals).toEqual([]);
    expect(sessions.get(P1)).toBeNull();
    expect(sessions.get(P2)).not.toBeNull();
    // The folder's last edits are saved and its watcher stopped.
    expect(syncs.get(P1)!.scanNow).toHaveBeenCalled();
    expect(syncs.get(P1)!.close).toHaveBeenCalled();
  });

  it('gives the shell a UTF-8 locale when it has none, and keeps the one it has', () => {
    const config = { home: '/home/o', shell: '/bin/bash', ownHome: false };
    expect(shellEnv({ PATH: '/usr/bin' }, config, P1).LANG).toBe('C.UTF-8');
    expect(shellEnv({ LANG: 'de_DE.UTF-8' }, config, P1).LANG).toBe('de_DE.UTF-8');
  });

  it('attaches to the project tmux session when tmux is installed', () => {
    expect(terminalCommand('/bin/bash', P1, null)).toEqual(['/bin/bash', '-l']);
    expect(terminalCommand('/bin/bash', P1, '/usr/bin/tmux')).toEqual([
      '/usr/bin/tmux',
      '-u',
      '-L',
      tmuxSocket(P1),
      'attach-session',
      '-t',
      'main',
    ]);
  });

  it('reads the project back from its tmux socket name', () => {
    const id = '01a25eaa-4f5c-7a02-acc9-730c1a286381';
    expect(socketProject(tmuxSocket(id))).toBe(id);
    expect(socketProject('default')).toBeNull();
    expect(socketProject(`orngpages-${id}-x`)).toBeNull();
  });

  it('makes the tmux session in the folder before ttyd attaches, and again on each start', async () => {
    const { tmux, ensured } = fakeTmux();
    const { sessions, calls } = setup({ tmux });
    await sessions.start(P1, 'o');
    expect(ensured).toHaveLength(1);
    expect(ensured[0]!.socket).toBe(tmuxSocket(P1));
    expect(ensured[0]!.shell).toMatchObject({
      command: ['/bin/zsh', '-l'],
      configFile: '/tmp/tmux.conf',
    });
    expect(ensured[0]!.shell.env.ORNGPAGES_PROJECT_ID).toBe(P1);
    expect(calls[0]!.args).toContain('attach-session');
    // Reconnect after the shell was exited: made again; the same ttyd.
    await sessions.start(P1, 'o');
    expect(ensured).toHaveLength(2);
    expect(calls).toHaveLength(1);
  });

  it('keeps an idle terminal running while a program works in it, and ends its tmux on Stop', async () => {
    const { tmux, running, killed } = fakeTmux();
    const { sessions, advance } = setup({ tmux });
    await sessions.start(P1, 'o');
    await sessions.start(P2, 'o');
    running.set(tmuxSocket(P1), ['claude']);
    running.set(tmuxSocket(P2), ['bash']);
    advance(31 * 60_000);
    // Claude Code works with no tab open: kept. A bare shell: stopped, with its tmux.
    expect(await sessions.sweep()).toEqual([P2]);
    expect(sessions.get(P1)).not.toBeNull();
    expect(killed).toEqual([tmuxSocket(P2)]);
    await sessions.stop(P1);
    expect(killed).toEqual([tmuxSocket(P2), tmuxSocket(P1)]);
  });

  it('leaves what runs in tmux running when the app shuts down', async () => {
    const { tmux, killed } = fakeTmux();
    const { sessions, children } = setup({ tmux });
    await sessions.start(P1, 'o');
    await sessions.stopAll();
    expect(children[0]!.signals).toEqual(['SIGTERM']);
    expect(killed).toEqual([]);
  });

  it('forgets a terminal whose ttyd exits by itself', async () => {
    const { sessions, children } = setup();
    await sessions.start(P1, 'o');
    children[0]!.emit('exit', 1, null);
    await vi.waitFor(() => expect(sessions.get(P1)).toBeNull());
  });

  it('says ttyd is missing when it is not installed', async () => {
    const missing = Object.assign(new Error('spawn ttyd ENOENT'), { code: 'ENOENT' });
    const { sessions, syncs } = setup({ waitFails: missing });
    const error = await sessions.start(P1, 'o').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TerminalStartError);
    expect((error as TerminalStartError).code).toBe('TTYD_MISSING');
    expect(sessions.get(P1)).toBeNull();
    expect(syncs.get(P1)!.close).toHaveBeenCalled();
  });

  it(`runs at most ${MAX_SESSIONS} terminals`, async () => {
    const { sessions } = setup();
    for (let index = 0; index < MAX_SESSIONS; index += 1) {
      // oxlint-disable-next-line no-await-in-loop -- one after another
      await sessions.start(`0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a6${index}`, 'o');
    }
    await expect(sessions.start(P1, 'o')).rejects.toMatchObject({ code: 'TOO_MANY' });
  });

  it('stops every terminal on shutdown', async () => {
    const { sessions, children } = setup();
    await sessions.start(P1, 'o');
    await sessions.start(P2, 'o');
    await sessions.stopAll();
    expect(children.every((child) => child.signals.includes('SIGTERM'))).toBe(true);
    expect(sessions.get(P1)).toBeNull();
  });

  it("pulls other writers' saves into the folder when the project's version moves", async () => {
    vi.useFakeTimers();
    try {
      let head = 'v1';
      const { sessions, syncs } = setup({ head: () => head });
      await sessions.start(P1, 'o');
      head = 'v2';
      await vi.advanceTimersByTimeAsync(60_000);
      expect(syncs.get(P1)!.pull).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(syncs.get(P1)!.pull).toHaveBeenCalledTimes(1);
      await sessions.stopAll();
    } finally {
      vi.useRealTimers();
    }
  });
});
