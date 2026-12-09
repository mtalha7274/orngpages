import { formOriginHost } from '@repo/shared';
import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type Redis from 'ioredis';
import { Repository } from 'typeorm';
import { EntitlementService } from '../plans/entitlement.service';
import { AppConfigService } from '../config/app-config.service';
import { type ProjectEntity, UserEntity } from '../database/entities';
import { NotificationsService } from '../notifications/notifications.service';
import { REDIS_CLIENT } from '../redis/redis.module';
import { isPlatformOrigin } from './form-origin';
import type { FormRefusal } from './form-refusals';

/** CODE-EXPORT-PLAN CE4.4: messages a day one project takes from outside sites (spam can't fill the Leads tab). */
export const OUTSIDE_POSTS_PER_DAY = 200;
const DAY_SECONDS = 24 * 60 * 60;

/** CE4.2, CE4.4, CE4.6: who may post from outside, the daily cap, and the owner's notice when posts are refused. */
@Injectable()
export class OutsideFormsService {
  constructor(
    private readonly entitlements: EntitlementService,
    private readonly notifications: NotificationsService,
    private readonly config: AppConfigService,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** Our own hosts: the sites' root domain, the dashboard, the admin, OrngBot and previews. */
  platformDomains(): string[] {
    const { ROOT_DOMAIN, APP_URL } = this.config.get('core');
    const hosts = [ROOT_DOMAIN, hostOf(APP_URL), hostOf(this.config.get('admin').ADMIN_URL)];
    const assistant = this.config.get('assistant')?.ASSISTANT_APP_URL;
    if (assistant) hosts.push(hostOf(assistant));
    return hosts.filter((host): host is string => Boolean(host));
  }

  /** CE4.2: `origin` (already normalised) is one the owner listed, and not one of ours. */
  isAllowedOrigin(project: Pick<ProjectEntity, 'formOrigins'>, origin: string): boolean {
    return (
      (project.formOrigins ?? []).includes(origin) &&
      !isPlatformOrigin(origin, this.platformDomains())
    );
  }

  /** CE0.11, CE4.2: posts are taken while the project exists, isn't suspended, and is live or could go live under
   * the account's limit (so it counts as one of its live projects). */
  async refusal(
    project: Pick<
      ProjectEntity,
      'userId' | 'status' | 'deletedAt' | 'unpublishReason' | 'safetyStatus'
    >,
  ): Promise<FormRefusal | null> {
    if (project.deletedAt) {
      return 'SITE_DELETED';
    }
    if (
      project.safetyStatus === 'blocked' ||
      project.unpublishReason === 'SUSPENDED' ||
      project.unpublishReason === 'TAKEDOWN'
    ) {
      return 'SITE_SUSPENDED';
    }
    const owner = await this.users.findOne({
      where: { id: project.userId },
      select: { id: true, suspendedAt: true },
    });
    if (!owner || owner.suspendedAt) {
      return 'SITE_SUSPENDED';
    }
    if (project.status === 'PUBLISHED') {
      return null;
    }
    const entitled = await this.entitlements.canPublish(project.userId, project);
    return entitled.allowed ? null : 'LIVE_LIMIT';
  }

  /** CE4.4: counts one outside message; false past `OUTSIDE_POSTS_PER_DAY` today (UTC). A Redis outage lets it in. */
  async underDailyCap(projectId: string): Promise<boolean> {
    const key = `form-outside:day:${projectId}:${new Date().toISOString().slice(0, 10)}`;
    const count = await this.redis.incr(key).catch(() => 0);
    if (count === 1) {
      await this.redis.expire(key, DAY_SECONDS).catch(() => undefined);
    }
    return count <= OUTSIDE_POSTS_PER_DAY;
  }

  /** CE4.6: one notice a day per project and reason ("Your form on www.example.com is being turned away: …"). */
  async notifyRefusal(
    project: Pick<ProjectEntity, 'id' | 'userId'>,
    origin: string,
    reason: FormRefusal,
  ): Promise<void> {
    const first = await this.redis
      .set(`form-refused:${project.id}:${reason}`, '1', 'EX', DAY_SECONDS, 'NX')
      .catch(() => null);
    if (first !== 'OK') {
      return;
    }
    await this.notifications.create(project.userId, project.id, 'FORM_REFUSED', {
      origin,
      host: formOriginHost(origin),
      reason,
    });
  }
}

function hostOf(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' ? null : host;
  } catch {
    return null;
  }
}
