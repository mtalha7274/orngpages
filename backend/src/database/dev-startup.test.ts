import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const backend = resolve(__dirname, '../..');
const { scripts } = JSON.parse(readFileSync(join(backend, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const commands = ['dev', 'dev:api', 'dev:worker', 'dev:sites', 'dev:apps'];

/** Execute the real startup/preflight scripts with stand-ins for migrations and long-running services. */
function start(command: string, migrationExit = 0, appEnv = 'dev') {
  const directory = mkdtempSync(join(tmpdir(), 'builder-dev-startup-'));
  const log = join(directory, 'startup.log');
  try {
    writeFileSync(
      join(directory, 'pnpm'),
      `#!/usr/bin/env bash
set -euo pipefail
case "$1" in
  dev:prepare) exec bash -c "$DEV_STARTUP_PREPARE" ;;
  db:migrate)
    printf 'migrations\\n' >> "$DEV_STARTUP_LOG"
    exit "$DEV_STARTUP_MIGRATION_EXIT"
    ;;
  *) printf 'Unexpected pnpm command: %s\\n' "$1" >&2; exit 99 ;;
esac
`,
      { mode: 0o755 },
    );
    writeFileSync(
      join(directory, 'concurrently'),
      '#!/usr/bin/env bash\nprintf \'services\\n\' >> "$DEV_STARTUP_LOG"\n',
      { mode: 0o755 },
    );
    const result = spawnSync('bash', ['-c', scripts[command]!], {
      cwd: backend,
      encoding: 'utf8',
      timeout: 10_000,
      env: {
        ...process.env,
        PATH: `${directory}:${process.env.PATH ?? ''}`,
        APP_ENV: appEnv,
        DEV_STARTUP_PREPARE: scripts['dev:prepare'],
        DEV_STARTUP_LOG: log,
        DEV_STARTUP_MIGRATION_EXIT: String(migrationExit),
      },
    });
    return {
      status: result.status,
      error: result.error,
      stderr: result.stderr,
      events: existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : [],
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe('development startup migrations', () => {
  it.each(commands)('%s runs migrations before launching services', (command) => {
    const result = start(command);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(0);
    expect(result.events).toEqual(['migrations', 'services']);
  });

  it.each(commands)('%s stays stopped when migrations fail', (command) => {
    const result = start(command, 23);
    expect(result.status).toBe(23);
    expect(result.events).toEqual(['migrations']);
  });

  it('refuses production configuration before running migrations', () => {
    const result = start('dev', 0, 'prod');
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Development startup requires APP_ENV=dev');
    expect(result.events).toEqual([]);
  });
});
