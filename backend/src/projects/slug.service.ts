import { randomBytes } from 'node:crypto';
import { RESERVED_SLUGS, slugify } from '@repo/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import type Redis from 'ioredis';
import { ProjectEntity } from '../database/entities';
import { REDIS_CLIENT } from '../redis/redis.module';
import { slugRedirectKey } from './slug-redirect';

@Injectable()
export class SlugService {
  constructor(
    @InjectRepository(ProjectEntity) private readonly projects: Repository<ProjectEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** `site-{6 random chars}`, used as a project's temporary slug at creation (B4.1.1). */
  randomPlaceholder(): string {
    return `site-${randomBytes(4).toString('hex').slice(0, 6)}`;
  }

  /** True when `slug` is well-formed, not reserved, and not already taken by another project (B4.2.3). */
  async isAvailable(slug: string, excludeProjectId?: string): Promise<boolean> {
    if (RESERVED_SLUGS.has(slug)) {
      return false;
    }
    // A deleted site keeps its address until it's restored or purged (MULTI-PROJECT M1.2), so it counts here.
    const existing = await this.projects.findOne({
      where: excludeProjectId ? { slug, id: Not(excludeProjectId) } : { slug },
      withDeleted: true,
    });
    if (existing) {
      return false;
    }
    // An address another site gave up recently still redirects there (B4.2.5), so it isn't free yet.
    const redirectsTo = await this.redis.get(slugRedirectKey(slug)).catch(() => null);
    return !redirectsTo || redirectsTo === excludeProjectId;
  }

  /** Turns free text into a unique, available slug, appending `-2`, `-3`, … on collision (B4.2.3). */
  async generateUnique(from: string, excludeProjectId?: string): Promise<string> {
    const base = slugify(from) || this.randomPlaceholder();
    const candidateBase = base.length >= 3 ? base : `${base}-site`;
    let candidate = candidateBase;
    let suffix = 2;
    // Each attempt depends on the previous one's result, so this can't be parallelized.
    // eslint-disable-next-line no-await-in-loop
    while (!(await this.isAvailable(candidate, excludeProjectId))) {
      candidate = `${candidateBase}-${suffix}`;
      suffix += 1;
    }
    return candidate;
  }

  /** For `GET .../slug-availability`: an available slug, plus a suggestion when the requested one isn't. */
  async checkAvailability(
    slug: string,
    excludeProjectId?: string,
  ): Promise<{ available: boolean; suggestions: string[] }> {
    const available = await this.isAvailable(slug, excludeProjectId);
    if (available) {
      return { available: true, suggestions: [] };
    }
    return { available: false, suggestions: [await this.generateUnique(slug, excludeProjectId)] };
  }
}
