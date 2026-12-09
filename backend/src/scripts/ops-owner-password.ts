import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { PasswordSchema } from '@repo/shared';
import { PasswordService } from '../auth/password.service';
import { createDataSource } from '../database/data-source';

/**
 * `pnpm ops:owner-password` (OPEN-SOURCE-PLAN OS2.1): sets a new password for a self-hosted install's owner, for when
 * email isn't set up and Forgot password can't send a link. Run on the server:
 *
 *   docker compose run --rm -it api node dist/scripts/ops-owner-password.js
 *
 * It asks for the password (or reads `OWNER_PASSWORD`, for scripts), signs the owner out everywhere and prints nothing
 * secret. With more than one account (a hosted database), it needs `--email <address>`.
 */
async function main(): Promise<void> {
  const emailFlag = process.argv.indexOf('--email');
  const email = emailFlag === -1 ? undefined : process.argv[emailFlag + 1]?.trim().toLowerCase();

  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    const owners = (await dataSource.query(
      `SELECT id, email FROM users WHERE product = 'pages'
         AND ($1::text IS NULL OR lower(email) = $1) ORDER BY "createdAt" LIMIT 2`,
      [email ?? null],
    )) as { id: string; email: string }[];
    if (owners.length === 0) {
      console.error(
        email
          ? `No account with the email ${email}.`
          : 'No account yet: open the dashboard and create it first.',
      );
      process.exitCode = 1;
      return;
    }
    if (owners.length > 1) {
      console.error('This database has more than one account. Name one with --email <address>.');
      process.exitCode = 1;
      return;
    }
    const owner = owners[0]!;

    const password = process.env.OWNER_PASSWORD ?? (await ask(`New password for ${owner.email}: `));
    const valid = PasswordSchema.safeParse(password);
    if (!valid.success) {
      console.error(`${valid.error.issues[0]?.message ?? 'Choose another password'}.`);
      process.exitCode = 1;
      return;
    }

    const passwordHash = await new PasswordService().hash(valid.data);
    await dataSource.transaction(async (manager) => {
      await manager.query(
        `UPDATE users SET "passwordHash" = $1, "updatedAt" = now() WHERE id = $2`,
        [passwordHash, owner.id],
      );
      // As Reset password does (`AuthService.logoutAll`): every signed-in device has to sign in again.
      await manager.query(
        `UPDATE refresh_tokens SET "revokedAt" = now() WHERE "userId" = $1 AND "revokedAt" IS NULL`,
        [owner.id],
      );
    });
    console.log(
      `Password changed for ${owner.email}. Every device was signed out; sign in with the new one.`,
    );
  } finally {
    await dataSource.destroy();
  }
}

/** Reads a line without echoing it: the prompt goes to stdout, the typing to a stream that drops it. */
async function ask(question: string): Promise<string> {
  if (!process.stdin.isTTY) {
    console.error(
      'No terminal to ask on: set OWNER_PASSWORD, or run with `docker compose run --rm -it`.',
    );
    process.exit(1);
  }
  process.stdout.write(question);
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output: silent, terminal: true });
  try {
    return (await rl.question('')).trim();
  } finally {
    rl.close();
    process.stdout.write('\n');
  }
}

void main();
