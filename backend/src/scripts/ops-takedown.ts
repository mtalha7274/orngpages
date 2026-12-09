import Redis from 'ioredis';
import { AppConfigService } from '../config/app-config.service';
import { createDataSource } from '../database/data-source';
import { ProjectEntity } from '../database/entities';
import { SITE_CACHE_INVALIDATE_CHANNEL } from '../publishing/deployments.service';

function parseArgs(argv: string[]): { slug: string; reason: string } {
  const [slug, ...rest] = argv;
  const reasonFlagIndex = rest.indexOf('--reason');
  const reason =
    reasonFlagIndex >= 0
      ? rest
          .slice(reasonFlagIndex + 1)
          .join(' ')
          .trim()
      : '';
  return { slug: slug ?? '', reason };
}

/** `pnpm ops:takedown <slug> --reason "<why>"` (B15.4.6): V1 has no moderation UI, so an abuse takedown is
 * this operator-run script. Mirrors `DeploymentsService.takedown` (which the same code path in the app would
 * use if it had DI available) rather than importing `DeploymentsService` itself, since standing up its full
 * dependency graph (queue, storage, asset service, etc.) just to flip one row isn't worth it for a one-shot
 * ops script — same standalone-script shape as `ops-credits-report.ts` and `ops-domain-diagnose.ts`. */
async function main(): Promise<void> {
  const { slug, reason } = parseArgs(process.argv.slice(2));
  if (!slug || !reason) {
    console.error('Usage: pnpm ops:takedown <slug> --reason "<why this site is coming down>"');
    process.exitCode = 1;
    return;
  }

  const config = new AppConfigService(process.env);
  const dataSource = createDataSource();
  await dataSource.initialize();
  try {
    const projects = dataSource.getRepository(ProjectEntity);
    const project = await projects.findOne({ where: { slug } });
    if (!project) {
      console.error(`No project found with slug "${slug}".`);
      process.exitCode = 1;
      return;
    }
    if (project.unpublishReason === 'TAKEDOWN') {
      console.log(
        `"${slug}" is already taken down (reason: ${project.takedownReason ?? 'none recorded'}).`,
      );
      return;
    }

    await projects.update(project.id, {
      status: 'UNPUBLISHED',
      unpublishReason: 'TAKEDOWN',
      takedownReason: reason,
    });

    const { REDIS_URL } = config.get('redis');
    const redis = new Redis(REDIS_URL);
    try {
      const host = project.customDomain ?? `${project.slug}.${config.get('core').ROOT_DOMAIN}`;
      await redis.publish(SITE_CACHE_INVALIDATE_CHANNEL, JSON.stringify({ hosts: [host] }));
    } finally {
      redis.disconnect();
    }

    console.log(
      `Took down "${slug}" (project ${project.id}). Republishing is blocked until this is cleared.`,
    );
    console.log(`Reason recorded: ${reason}`);
    console.log(
      `To restore: UPDATE projects SET "unpublishReason" = NULL, "takedownReason" = NULL WHERE id = '${project.id}'; then the owner can republish from the dashboard.`,
    );
  } finally {
    await dataSource.destroy();
  }
}

main().catch((error: unknown) => {
  console.error('Takedown failed', error);
  process.exitCode = 1;
});
