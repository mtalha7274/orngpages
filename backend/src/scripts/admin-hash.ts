import { PasswordService } from '../auth/password.service';

/** `pnpm --filter @repo/backend admin:hash '<password>'` (ADMIN-PLAN A1.1): prints the argon2id hash for
 * `ADMIN_PASSWORD_HASH`. Paste it single-quoted, since it contains `$`. */
async function main(): Promise<void> {
  const password = process.argv[2];
  if (!password || password.length < 12) {
    console.error("Usage: pnpm --filter @repo/backend admin:hash '<password of 12+ characters>'");
    process.exitCode = 1;
    return;
  }
  const hash = await new PasswordService().hash(password);
  console.log(`ADMIN_PASSWORD_HASH='${hash}'`);
}

main().catch((error: unknown) => {
  console.error('Hashing failed', error);
  process.exitCode = 1;
});
