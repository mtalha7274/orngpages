import { Injectable, Logger } from '@nestjs/common';
import { AppConfigService } from '../config/app-config.service';

export const CDN_PURGER = Symbol('CDN_PURGER');

export interface CdnPurger {
  /** `paths` are the site's page paths (`/`, `/services`…); robots.txt and sitemap.xml are always included. */
  purge(hosts: string[], paths?: string[]): Promise<void>;
}

/** Dev, and prod without Cloudflare configured (B10.4.1). */
@Injectable()
export class NoopPurger implements CdnPurger {
  private readonly logger = new Logger('publishing');

  async purge(hosts: string[], paths: string[] = ['/']): Promise<void> {
    this.logger.debug(`cdn_purge.noop hosts=${hosts.join(',')} paths=${paths.length}`);
  }
}

const PURGE_BATCH = 30;

/** Purges every page, `/robots.txt` and `/sitemap.xml` for every affected host (B10.4.1, C7.4). */
@Injectable()
export class CloudflarePurger implements CdnPurger {
  private readonly logger = new Logger('publishing');

  constructor(private readonly config: AppConfigService) {}

  async purge(hosts: string[], paths: string[] = ['/']): Promise<void> {
    const { CLOUDFLARE_API_TOKEN, CLOUDFLARE_ZONE_ID } = this.config.get('cdn');
    const files = hosts.flatMap((host) => [
      ...paths.map((path) => `https://${host}${path}`),
      `https://${host}/robots.txt`,
      `https://${host}/sitemap.xml`,
    ]);
    try {
      // Cloudflare takes at most 30 URLs per purge request (a store has a page per product, DY2.4).
      for (let start = 0; start < files.length; start += PURGE_BATCH) {
        // eslint-disable-next-line no-await-in-loop -- batches one after another, under the API's rate limit
        const response = await fetch(
          `https://api.cloudflare.com/client/v4/zones/${CLOUDFLARE_ZONE_ID}/purge_cache`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${CLOUDFLARE_API_TOKEN}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ files: files.slice(start, start + PURGE_BATCH) }),
          },
        );
        if (!response.ok) {
          throw new Error(`Cloudflare purge failed: ${response.status}`);
        }
      }
    } catch (error) {
      // B10.4.2: failures are logged and retried as a job by the caller; a short `s-maxage` bounds staleness.
      this.logger.warn(
        `cdn_purge.failed hosts=${hosts.join(',')}`,
        error instanceof Error ? error.stack : error,
      );
      throw error;
    }
  }
}

/** `NoopPurger` in dev, or in prod without Cloudflare credentials configured (B10.4.1). */
export function cdnPurgerFactory(config: AppConfigService): CdnPurger {
  const { CLOUDFLARE_API_TOKEN, CLOUDFLARE_ZONE_ID } = config.get('cdn');
  return CLOUDFLARE_API_TOKEN && CLOUDFLARE_ZONE_ID
    ? new CloudflarePurger(config)
    : new NoopPurger();
}
