import { getSectionDefinition, type SectionType } from '@repo/shared';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import {
  PageSectionEntity,
  ProjectEntity,
  SubscriptionEntity,
  UserEntity,
} from '../../src/database/entities';
import { TokenService } from '../../src/auth/token.service';

const DEFAULT_THEME = THEME_PRESETS[0]!.theme;

/** Test data builders (B1.8.4): sensible defaults, override just what the test cares about. */
export function userFactory(dataSource: DataSource) {
  return (overrides: Partial<UserEntity> = {}) =>
    dataSource.getRepository(UserEntity).save(
      dataSource.getRepository(UserEntity).create({
        email: `owner-${uuidv7()}@example.com`,
        passwordHash: 'not-a-real-hash',
        name: 'Test Owner',
        ...overrides,
      }),
    );
}

export function projectFactory(dataSource: DataSource) {
  return (overrides: Partial<ProjectEntity> & { userId: string }) =>
    dataSource.getRepository(ProjectEntity).save(
      dataSource.getRepository(ProjectEntity).create({
        name: 'Test Business',
        slug: `test-business-${uuidv7()}`,
        theme: DEFAULT_THEME,
        siteSettings: { businessName: 'Test Business', socials: {} },
        ...overrides,
      }),
    );
}

export function sectionFactory(dataSource: DataSource) {
  return (
    overrides: Partial<Omit<PageSectionEntity, 'type'>> & { projectId: string; type?: SectionType },
  ) => {
    const type = overrides.type ?? 'hero';
    const definition = getSectionDefinition(type);
    return dataSource.getRepository(PageSectionEntity).save(
      dataSource.getRepository(PageSectionEntity).create({
        type,
        variant: definition.defaultVariant,
        order: 0,
        content: definition.defaultContent?.({ businessName: 'Test Business', socials: {} }) ?? {},
        isVisible: true,
        ...overrides,
      }),
    );
  };
}

/** A supertest agent that sends a valid access token for `user` on every request (B1.8.4). */
export function authedAgent(
  app: INestApplication,
  user: Pick<UserEntity, 'id'>,
): {
  get: (url: string) => request.Test;
  post: (url: string) => request.Test;
  put: (url: string) => request.Test;
  patch: (url: string) => request.Test;
  delete: (url: string) => request.Test;
} {
  const token = app.get(TokenService).signAccessToken({ sub: user.id, sid: uuidv7() });
  const server = app.getHttpServer() as Parameters<typeof request>[0];
  const withAuth = (req: request.Test) => req.set('Authorization', `Bearer ${token}`);
  return {
    get: (url) => withAuth(request(server).get(url)),
    post: (url) => withAuth(request(server).post(url)),
    put: (url) => withAuth(request(server).put(url)),
    patch: (url) => withAuth(request(server).patch(url)),
    delete: (url) => withAuth(request(server).delete(url)),
  };
}

/** An active plan, as our team would set one by hand (billing is on in tests). */
export function planFactory(dataSource: DataSource) {
  return (userId: string, plan: 'starter' | 'pro' | 'business' = 'pro') =>
    dataSource.getRepository(SubscriptionEntity).save(
      dataSource.getRepository(SubscriptionEntity).create({
        id: uuidv7(),
        userId,
        plan,
        source: 'manual',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      }),
    );
}

/** ORNGBOT-PRICING-PLAN BP2.1: an OrngBot plan (Free is no row). */
export function botPlanFactory(dataSource: DataSource) {
  return (userId: string, plan: 'basic' | 'growth' | 'agency' = 'growth') =>
    dataSource.getRepository(SubscriptionEntity).save(
      dataSource.getRepository(SubscriptionEntity).create({
        id: uuidv7(),
        userId,
        product: 'bot',
        plan: plan as SubscriptionEntity['plan'],
        source: 'manual',
        status: 'active',
        currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000),
      }),
    );
}

/** BP0.3: OrngBot credits (pack credits, in credits) on the account's OrngBot wallet. */
export function botCreditsFactory(dataSource: DataSource) {
  return async (userId: string, credits: number) => {
    await dataSource.query(
      `INSERT INTO bot_wallets ("userId", pack) VALUES ($1, $2)
       ON CONFLICT ("userId") DO UPDATE SET pack = EXCLUDED.pack`,
      [userId, Math.round(credits * 10_000)],
    );
  };
}
