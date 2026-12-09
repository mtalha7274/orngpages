import { AppConfigService } from '../config/app-config.service';
import { createDataSource } from '../database/data-source';
import {
  AssistantWebhookEntity,
  SiteSecretEntity,
  SiteSecretEventEntity,
} from '../database/entities';
import { open, parseMasterKeys, seal } from '../secrets/site-secrets.crypto';

/**
 * `pnpm ops:rotate-site-secrets` (DYNAMIC-SITES-PLAN §16, DY4.1): re-encrypts every owner secret that isn't on
 * `SITE_SECRETS_CURRENT`. Add the new key to `SITE_SECRETS_KEYS` in `backend/.site-secrets.<env>`, point
 * `SITE_SECRETS_CURRENT` at it, restart the api and worker, run this, then remove the old key
 * (docs/runbooks/site-secrets.md). Safe to run again: rows already on the current key are skipped.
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
    console.log(
      `Re-encrypted ${moved} secret(s) to ${master.current}; ${failed} failed; ${rows.length} in total.`,
    );
    // ORNGBOT-FEATURES-PLAN BF11: bots' webhook secrets are sealed with the same keys (`<botId>:webhook:<id>`).
    const hooks = dataSource.getRepository(AssistantWebhookEntity);
    const hookRows = (await hooks.find()).filter((row) => row.keyVersion !== master.current);
    let hooksMoved = 0;
    for (const row of hookRows) {
      const name = `webhook:${row.id}`;
      try {
        // eslint-disable-next-line no-await-in-loop -- one row at a time, each committed on its own
        await hooks.update(
          row.id,
          seal(master, row.botId, name, open(master, row.botId, name, row)),
        );
        hooksMoved += 1;
      } catch {
        failed += 1;
        console.error(
          `Couldn't re-encrypt webhook ${row.id} (${row.keyVersion}): is its key still listed?`,
        );
      }
    }
    console.log(`Re-encrypted ${hooksMoved} of ${hookRows.length} webhook secret(s).`);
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
