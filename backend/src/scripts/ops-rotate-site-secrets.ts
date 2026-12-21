import { AppConfigService } from '../config/app-config.service';
import { createDataSource } from '../database/data-source';
import {
  SiteSecretEntity,
  SiteSecretEventEntity,
  SupabaseConnectionEntity,
} from '../database/entities';
import { open, parseMasterKeys, seal } from '../secrets/site-secrets.crypto';

/**
 * `pnpm ops:rotate-site-secrets` (DYNAMIC-SITES-PLAN §16, DY4.1): re-encrypts every owner secret that isn't on
 * `SITE_SECRETS_CURRENT`. Add the new key to `SITE_SECRETS_KEYS` in `backend/.site-secrets.<env>`, point
 * `SITE_SECRETS_CURRENT` at it, restart the api and worker, run this, then remove the old key
 * a day later (docs/runbooks/site-secrets.md). Safe to run again: rows already on the current key are skipped. An edition that
 * seals its own secrets with these keys re-seals them with its own script.
 */
async function main(): Promise<void> {
  const { SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT } = new AppConfigService(process.env).get(
    'secrets',
  );
  const master = parseMasterKeys(SITE_SECRETS_KEYS, SITE_SECRETS_CURRENT);
  if (!master) {
    console.error('SITE_SECRETS_KEYS is not set (backend/.site-secrets.<env>).');
    process.exitCode = 1;
    return;
  }
  const dataSource = createDataSource();
  await dataSource.initialize();
  let moved = 0;
  let failed = 0;
  try {
    const secrets = dataSource.getRepository(SiteSecretEntity);
    const events = dataSource.getRepository(SiteSecretEventEntity);
    const rows = await secrets.find();
    for (const row of rows.filter((candidate) => candidate.keyVersion !== master.current)) {
      try {
        const sealed = seal(
          master,
          row.projectId,
          row.name,
          open(master, row.projectId, row.name, row),
        );
        // eslint-disable-next-line no-await-in-loop -- one row at a time, each committed on its own
        await secrets.update(row.id, sealed);
        // eslint-disable-next-line no-await-in-loop -- recorded after each row
        await events.insert(
          events.create({
            projectId: row.projectId,
            name: row.name,
            action: 'ROTATE',
            actor: 'system',
            detail: `${row.keyVersion}→${master.current}`,
          }),
        );
        moved += 1;
      } catch {
        failed += 1;
        console.error(
          `Couldn't re-encrypt secret ${row.id} (${row.name}, ${row.keyVersion}): is its key still listed?`,
        );
      }
    }
    // EXTERNAL-BACKEND-PLAN EB2.1: owners' approvals on Supabase (a quiet one isn't re-sealed by a refresh).
    const connections = dataSource.getRepository(SupabaseConnectionEntity);
    const approvals = await connections.find();
    for (const row of approvals.filter((candidate) => candidate.keyVersion !== master.current)) {
      try {
        const sealed = seal(master, 'supabase', row.id, open(master, 'supabase', row.id, row));
        // Only if it wasn't refreshed meanwhile: a refresh seals with the current key itself.
        // eslint-disable-next-line no-await-in-loop -- one row at a time, each committed on its own
        await connections.update({ id: row.id, keyVersion: row.keyVersion }, sealed);
        moved += 1;
      } catch {
        failed += 1;
        console.error(
          `Couldn't re-encrypt Supabase approval ${row.id} (${row.keyVersion}): is its key still listed?`,
        );
      }
    }
    // EB6.3: the secret Supabase signs its email calls with is made from the master key. The worker's next checks send
    // the new one; until then the old key has to stay listed.
    const [, hooks] = await dataSource.query<[unknown, number]>(
      `UPDATE project_backends SET "nextCheckAt" = now() WHERE status = 'ready'`,
    );
    if (hooks > 0) {
      console.log(
        `${hooks} Supabase project(s) get a new email secret within the day: remove the old key after that.`,
      );
    }
    console.log(
      `Re-encrypted ${moved} secret(s) to ${master.current}; ${failed} failed; ${rows.length + approvals.length} in total.`,
    );
    if (failed > 0) {
      process.exitCode = 1;
    }
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('Rotation failed', error instanceof Error ? error.message : 'error');
  process.exitCode = 1;
});
