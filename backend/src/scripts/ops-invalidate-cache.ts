import Redis from 'ioredis';
import { AppConfigService } from '../config/app-config.service';
import { createDataSource } from '../database/data-source';
import { ProjectEntity } from '../database/entities';
import { SITE_CACHE_INVALIDATE_CHANNEL } from '../publishing/deployments.service';

/** `pnpm ops:invalidate-cache <slug>` (B15.4.3): republishes the same `site-cache:invalidate` pub/sub
 * message `DeploymentsService` sends after every publish/rollback/unpublish, for when a `sites` instance is
 * suspected to be serving stale content and waiting out `HostResolverService`'s TTLs (60s local, 5m Redis)
 * isn't good enough — e.g. right after diagnosing and fixing the underlying cause, to confirm the fix
 * immediately rather than waiting. This is a resend of that message, not a new mechanism: if the root cause
 * is a `sites` instance that never received the original message (e.g. it was mid-restart), or a code bug
 * in cache invalidation itself, re-sending it won't help beyond a normal natural TTL expiry would. */
async function main(): Promise<void> {
  const slug = process.argv[2];
  if (!slug) {
    console.error('Usage: pnpm ops:invalidate-cache <slug>');
    process.exitCode = 1;
    return;
  }

  const config = new AppConfigService(process.env);
  const dataSource = createDataSource();
  await dataSource.initialize();
  let hosts: string[];
  try {
    const project = await dataSource.getRepository(ProjectEntity).findOne({ where: { slug } });
    if (!project) {
      console.error(`No project found with slug "${slug}".`);
      process.exitCode = 1;
      return;
    }
    const { ROOT_DOMAIN } = config.get('core');
    hosts = [
      `${project.slug}.${ROOT_DOMAIN}`,
      ...(project.customDomain ? [project.customDomain] : []),
    ];
  } finally {
    await dataSource.destroy();
  }

  const { REDIS_URL } = config.get('redis');
  const redis = new Redis(REDIS_URL);
  try {
    await redis.publish(SITE_CACHE_INVALIDATE_CHANNEL, JSON.stringify({ hosts }));
    console.log(`Invalidated: ${hosts.join(', ')}`);
  } finally {
    redis.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error('Cache invalidation failed', error);
  process.exitCode = 1;
});
