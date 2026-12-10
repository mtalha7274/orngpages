// OS5 (2026-12-10): the terminal container's one job. The api asks it, over a Unix socket on the terminal volume, to
// make a project's tmux session; the session's server, and so the shell with Claude Code or Codex in it, then lives in
// this container, which updates of the app don't replace. The api's ttyd attaches to it through the same volume.
// One JSON line each way: {"socket","folder","command","env","configFile"} -> {"ok":true} or {"ok":false,"error"}.
import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve, sep } from 'node:path';

const TMUX_DIR = process.env.TMUX_TMPDIR || '/data/terminal/tmux';
const PROJECTS_DIR = resolve(process.env.TERMINAL_PROJECTS_DIR || '/data/terminal/projects');
const SOCKET = join(TMUX_DIR, 'host.sock');
const SOCKET_NAME = /^orngpages-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SESSION = 'main';

function tmux(args, env = process.env) {
  return new Promise((done, fail) => {
    execFile('tmux', args, { timeout: 10_000, env }, (error, _stdout, stderr) =>
      error ? fail(new Error(stderr.trim() || error.message)) : done(),
    );
  });
}

const has = (socket) =>
  tmux(['-L', socket, 'has-session', '-t', SESSION]).then(
    () => true,
    () => false,
  );

const inside = (path, dir) => resolve(path).startsWith(dir + sep);

function check(request) {
  const { socket, folder, command, env, configFile } = request ?? {};
  if (typeof socket !== 'string' || !SOCKET_NAME.test(socket)) return 'Bad session name.';
  if (typeof folder !== 'string' || !inside(folder, PROJECTS_DIR)) return 'Bad folder.';
  if (typeof configFile !== 'string' || !inside(configFile, resolve(TMUX_DIR)))
    return 'Bad config file.';
  if (
    !Array.isArray(command) ||
    command.length === 0 ||
    !command.every((part) => typeof part === 'string')
  ) {
    return 'Bad command.';
  }
  if (
    !env ||
    typeof env !== 'object' ||
    !Object.values(env).every((value) => typeof value === 'string')
  ) {
    return 'Bad environment.';
  }
  return null;
}

async function ensure(request) {
  const problem = check(request);
  if (problem) throw new Error(problem);
  const { socket, folder, command, env, configFile } = request;
  if (await has(socket)) return;
  try {
    await tmux(
      [
        '-u',
        '-L',
        socket,
        '-f',
        configFile,
        'new-session',
        '-d',
        '-s',
        SESSION,
        '-c',
        folder,
        ...command,
      ],
      env,
    );
  } catch (error) {
    // Made meanwhile by another request: fine.
    if (!(await has(socket))) throw error;
  }
}

mkdirSync(TMUX_DIR, { recursive: true, mode: 0o700 });
rmSync(SOCKET, { force: true });
const server = createServer((connection) => {
  let buffer = '';
  connection.setEncoding('utf8');
  connection.on('error', () => connection.destroy());
  connection.on('data', (chunk) => {
    buffer += chunk;
    if (buffer.length > 256 * 1024) {
      connection.destroy();
      return;
    }
    const end = buffer.indexOf('\n');
    if (end === -1) return;
    const line = buffer.slice(0, end);
    buffer = '';
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      connection.end(`${JSON.stringify({ ok: false, error: 'Bad request.' })}\n`);
      return;
    }
    ensure(request).then(
      () => connection.end(`${JSON.stringify({ ok: true })}\n`),
      (error) => {
        console.error(`terminal-host: ${request.socket}: ${error.message}`);
        connection.end(`${JSON.stringify({ ok: false, error: error.message })}\n`);
      },
    );
  });
});
server.listen(SOCKET, () => {
  chmodSync(SOCKET, 0o600);
  console.log(`terminal-host: listening on ${SOCKET}`);
});
// The sessions keep running when this stops (tmux servers are their own processes); only the container's end stops
// them.
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
