import request from 'supertest';
import { AppSchemaSchema, DEFAULT_APP_SETTINGS, type AppDefinition } from '@repo/shared/app';
import { AppDbService } from '../../src/apps/app-db.service';
import { uuidv7 } from 'uuidv7';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ENTITIES,
  DeploymentEntity,
  AgentRunEntity,
  AgentSessionEntity,
  ProjectEntity,
  ProjectTransferEntity,
  SubscriptionEntity,
  UserEntity,
} from '../../src/database/entities';
import { SiteSecretsService } from '../../src/secrets/site-secrets.service';
import { EventBus } from '../../src/events/event-bus.service';
import { ProjectTeamEvents } from '../../src/edition/ports';
import { AppConfigService } from '../../src/config/app-config.service';
import { ProjectTransfersService } from '../../src/projects/project-transfers.service';
import { OwnershipLockInterceptor } from '../../src/projects/ownership-lock.interceptor';
import { createTestApp, type TestApp } from '../test-app';
import { signUpVerified, verificationToken } from './sign-up';
import { closeResetStateConnection, resetState } from './reset';
import { projectFactory } from '../factories';

const recipientUrl = (token: string) => `/api/v1/project-transfers/${token}`;

function auth(req: request.Test, token: string) {
  return req.set('Authorization', `Bearer ${token}`);
}

describe('project settings and ownership transfer', () => {
  let app: TestApp;
  let db: DataSource;
  let owner: { accessToken: string; id: string };
  let recipient: { accessToken: string; id: string };
  let projectId: string;
  const server = () => app.app.getHttpServer();
  const ownerUrl = () => `/api/v1/projects/${projectId}/transfer`;
  const tokenFromMail = () =>
    new URL(
      app.mail.sent
        .findLast((mail) => mail.subject === 'Project ownership invitation')!
        .html.match(/href="([^"]+)"/)![1]!,
    ).pathname
      .split('/')
      .at(-1)!;
  const invite = async (email = 'recipient@example.com') => {
    await auth(request(server()).post(ownerUrl()), owner.accessToken).send({ email }).expect(201);
    return tokenFromMail();
  };
  const accept = (token: string, user = recipient) =>
    auth(request(server()).post(`${recipientUrl(token)}/accept`), user.accessToken);

  async function deployment(
    status: 'QUEUED' | 'BUILDING' | 'LIVE',
    definition: AppDefinition | null = null,
    id = projectId,
  ) {
    const project = await db.getRepository(ProjectEntity).findOneByOrFail({ id });
    const repo = db.getRepository(DeploymentEntity);
    return repo.save(
      repo.create({
        projectId: id,
        status,
        contentVersion: 1,
        triggeredBy: 'OWNER',
        snapshot: {
          theme: project.theme,
          siteSettings: project.siteSettings,
          seo: {},
          sections: [],
          assets: {},
          schemaVersion: 1,
        },
        appDefinition: definition,
      }),
    );
  }

  beforeAll(async () => {
    app = await createTestApp();
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
    await resetState(db);
  });
  beforeEach(async () => {
    const first = await signUpVerified(app, 'owner@example.com');
    const second = await signUpVerified(app, 'recipient@example.com');
    owner = { accessToken: first.accessToken, id: first.response.body.user.id };
    recipient = { accessToken: second.accessToken, id: second.response.body.user.id };
    const created = await auth(request(server()).post('/api/v1/projects'), owner.accessToken)
      .send({ name: 'Client portal' })
      .expect(201);
    projectId = created.body.id;
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    app.mail.clear();
    await resetState(db);
  });
  afterAll(async () => {
    await db.destroy();
    await app.close();
    await closeResetStateConnection();
  });

  it('exposes project settings to its owner only and trims renamed projects', async () => {
    const settings = await auth(
      request(server()).get(`/api/v1/projects/${projectId}/settings`),
      owner.accessToken,
    ).expect(200);
    expect(settings.body).toEqual({
      owner: { name: null, email: 'owner@example.com' },
      transfer: null,
    });
    await auth(
      request(server()).get(`/api/v1/projects/${projectId}/settings`),
      recipient.accessToken,
    ).expect(404);
    const renamed = await auth(
      request(server()).patch(`/api/v1/projects/${projectId}`),
      owner.accessToken,
    )
      .send({ name: '  My application  ' })
      .expect(200);
    expect(renamed.body.name).toBe('My application');
  });

  it('transfers chats and credentials atomically, revokes the sender and leaves historical billing alone', async () => {
    const session = await db
      .getRepository(AgentSessionEntity)
      .save({ id: uuidv7(), projectId, userId: owner.id, title: 'Existing conversation' });
    const run = await db.getRepository(AgentRunEntity).save({
      id: uuidv7(),
      projectId,
      sessionId: session.id,
      userId: owner.id,
      triggerMessageId: 'historic-message',
      promptVersion: 'test',
      status: 'COMPLETED',
    });
    const secrets = app.app.get(SiteSecretsService);
    await secrets.set(projectId, 'stripe_key', 'private-token-that-moves', `owner:${owner.id}`);
    const appDb = app.app.get(AppDbService);
    const record = await appDb.withAppScope(projectId, 'live', async ({ records, where }) =>
      records.save(
        records.create({ ...where, collection: 'notes', data: { title: 'Existing record' } }),
      ),
    );
    await db
      .getRepository(ProjectEntity)
      .update(projectId, { customDomain: 'www.client.example.com' });
    const token = await invite('Recipient@Example.com');
    const before = await auth(
      request(server()).get(recipientUrl(token)),
      recipient.accessToken,
    ).expect(200);
    expect(before.body.projectName).toBe('Client portal');
    expect((await db.getRepository(ProjectEntity).findOneByOrFail({ id: projectId })).userId).toBe(
      owner.id,
    );
    await accept(token).expect(201);
    await accept(token).expect(201);
    await auth(request(server()).patch(`/api/v1/projects/${projectId}`), owner.accessToken)
      .send({ name: 'No longer allowed' })
      .expect(404);
    await auth(
      request(server()).get(`/api/v1/projects/${projectId}`),
      recipient.accessToken,
    ).expect(200);
    expect((await db.getRepository(AgentRunEntity).findOneByOrFail({ id: run.id })).userId).toBe(
      owner.id,
    );
    expect(
      (await db.getRepository(AgentSessionEntity).findOneByOrFail({ id: session.id })).userId,
    ).toBe(recipient.id);
    await db.getRepository(UserEntity).delete(owner.id);
    expect(await db.getRepository(AgentSessionEntity).findOneBy({ id: session.id })).not.toBeNull();
    expect(await secrets.get(projectId, 'stripe_key')).toBe('private-token-that-moves');
    const kept = await appDb.withAppScope(projectId, 'live', ({ records, where }) =>
      records.findOneByOrFail({ ...where, id: record.id }),
    );
    expect(kept.data.title).toBe('Existing record');
    expect(
      (await db.getRepository(ProjectEntity).findOneByOrFail({ id: projectId })).customDomain,
    ).toBe('www.client.example.com');
  });

  it('hands the sender\'s "keep me on the team" to the edition, which the recipient can untick (TEAMS-PLAN TM6)', async () => {
    const team = app.app.get(ProjectTeamEvents);
    const moved = vi.spyOn(team, 'movedInTx');
    await auth(request(server()).post(ownerUrl()), owner.accessToken)
      .send({ email: 'recipient@example.com', keepSender: true })
      .expect(201);
    const token = tokenFromMail();
    const settings = await auth(
      request(server()).get(`/api/v1/projects/${projectId}/settings`),
      owner.accessToken,
    ).expect(200);
    expect(settings.body.transfer.keepSender).toBe(true);
    const seen = await auth(
      request(server()).get(recipientUrl(token)),
      recipient.accessToken,
    ).expect(200);
    expect(seen.body.keepSender).toBe(true);
    await accept(token).send({ keepSender: false }).expect(201);
    expect(moved).toHaveBeenCalledTimes(1);
    expect(moved.mock.calls[0]![1]).toEqual({
      projectId,
      fromUserId: owner.id,
      toUserId: recipient.id,
      keepSender: false,
    });
  });

  it("keeps the sender on when the recipient leaves it ticked, and never when the sender didn't ask", async () => {
    const moved = vi.spyOn(app.app.get(ProjectTeamEvents), 'movedInTx');
    await auth(request(server()).post(ownerUrl()), owner.accessToken)
      .send({ email: 'recipient@example.com', keepSender: true })
      .expect(201);
    await accept(tokenFromMail()).send({}).expect(201);
    expect(moved.mock.calls[0]![1].keepSender).toBe(true);

    const other = await auth(request(server()).post('/api/v1/projects'), recipient.accessToken)
      .send({ name: 'Second' })
      .expect(201);
    await auth(
      request(server()).post(`/api/v1/projects/${other.body.id}/transfer`),
      recipient.accessToken,
    )
      .send({ email: 'owner@example.com' })
      .expect(201);
    await accept(tokenFromMail(), owner).send({ keepSender: true }).expect(201);
    expect(moved.mock.calls[1]![1].keepSender).toBe(false);
  });

  it('hides invitation data from unrelated and unverified accounts', async () => {
    const token = await invite();
    await auth(request(server()).get(recipientUrl(token)), owner.accessToken).expect(404);
    await accept(token, owner).expect(404);
    await db.getRepository(UserEntity).update(recipient.id, { emailVerifiedAt: null });
    await accept(token).expect(404);
    const hidden = await auth(
      request(server()).get(recipientUrl(token)),
      recipient.accessToken,
    ).expect(404);
    expect(hidden.body.projectName).toBeUndefined();
  });

  it('supports a recipient who signs up after being invited and returns them to the invitation after verification', async () => {
    const token = await invite('new-client@example.com');
    await request(server())
      .post('/api/v1/auth/signup')
      .send({
        email: 'new-client@example.com',
        password: 'correcthorsebattery',
        next: `/transfers/${token}`,
      })
      .expect(201);
    const verified = await request(server())
      .post('/api/v1/auth/verify-email')
      .send({ token: verificationToken(app, 'new-client@example.com') })
      .expect(200);
    expect(verified.body.next).toBe(`/transfers/${token}`);
    await accept(token, {
      id: verified.body.user.id,
      accessToken: verified.body.accessToken,
    }).expect(201);
  });

  it('enforces one invitation, cancellation and expiration', async () => {
    const token = await invite();
    await auth(request(server()).post(ownerUrl()), owner.accessToken)
      .send({ email: 'someone@example.com' })
      .expect(409);
    await auth(request(server()).delete(ownerUrl()), owner.accessToken).expect(204);
    await accept(token).expect(410);
    const replacement = await invite();
    await db
      .getRepository(ProjectTransferEntity)
      .update({ projectId }, { expiresAt: new Date(Date.now() - 1000) });
    await accept(replacement).expect(410);
    const fresh = await invite();
    expect(fresh).not.toBe(replacement);
  });

  it('rotates tokens on resend and enforces the cooldown', async () => {
    const original = await invite();
    await auth(request(server()).post(`${ownerUrl()}/resend`), owner.accessToken).expect(409);
    await db
      .getRepository(ProjectTransferEntity)
      .update({ projectId }, { lastAttemptAt: new Date(Date.now() - 61_000) });
    await auth(request(server()).post(`${ownerUrl()}/resend`), owner.accessToken).expect(201);
    const replacement = tokenFromMail();
    expect(replacement).not.toBe(original);
    await accept(original).expect(404);
    await accept(replacement).expect(201);
  });

  it('returns retryable delivery state without changing ownership when mail fails', async () => {
    vi.spyOn(app.mail, 'send').mockRejectedValueOnce(new Error('Mail offline'));
    const failed = await auth(request(server()).post(ownerUrl()), owner.accessToken)
      .send({ email: 'recipient@example.com' })
      .expect(201);
    expect(failed.body.delivery).toBe('failed');
    expect((await db.getRepository(ProjectEntity).findOneByOrFail({ id: projectId })).userId).toBe(
      owner.id,
    );
    await db
      .getRepository(ProjectTransferEntity)
      .update({ projectId }, { lastAttemptAt: new Date(Date.now() - 61_000) });
    const retried = await auth(
      request(server()).post(`${ownerUrl()}/resend`),
      owner.accessToken,
    ).expect(201);
    expect(retried.body.delivery).toBe('sent');
  });

  it('rejects acceptance at the recipient project limit', async () => {
    await Promise.all(
      Array.from({ length: 5 }, () => projectFactory(db)({ userId: recipient.id })),
    );
    const token = await invite();
    const result = await accept(token).expect(409);
    expect(result.body.error.code).toBe('PROJECT_LIMIT_REACHED');
  });

  it('checks an additional live-project slot even though the incoming project is published', async () => {
    const config = app.app.get(AppConfigService);
    const get = config.get.bind(config);
    vi.spyOn(config, 'get').mockImplementation((group: string) =>
      group === 'billing' ? { ...get('billing'), BILLING_ENABLED: true } : get(group as 'core'),
    );
    await db.getRepository(ProjectEntity).update(projectId, { status: 'PUBLISHED' });
    await projectFactory(db)({ userId: recipient.id, status: 'PUBLISHED' });
    // UP0.3: plans have a fair-use ceiling of live projects, not a small count; one our team set to 1 shows the rule.
    await db.getRepository(SubscriptionEntity).save({
      id: uuidv7(),
      userId: recipient.id,
      plan: 'starter',
      source: 'manual',
      customLiveSites: 1,
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 86400000),
    });
    const token = await invite();
    const blocked = await accept(token).expect(409);
    expect(blocked.body.error.code).toBe('TRANSFER_NEEDS_PLAN');
    await db
      .getRepository(SubscriptionEntity)
      .update({ userId: recipient.id }, { customLiveSites: 2 });
    await accept(token).expect(201);
    expect((await db.getRepository(ProjectEntity).findOneByOrFail({ id: projectId })).status).toBe(
      'PUBLISHED',
    );
  });

  it.each(['QUEUED', 'RUNNING', 'AWAITING_APPROVAL'] as const)(
    'rejects acceptance while AI work is %s',
    async (status) => {
      const session = await db
        .getRepository(AgentSessionEntity)
        .save({ id: uuidv7(), projectId, userId: owner.id });
      await db.getRepository(AgentRunEntity).save({
        id: uuidv7(),
        projectId,
        sessionId: session.id,
        userId: owner.id,
        triggerMessageId: 'pending-message',
        promptVersion: 'test',
        status,
      });
      const token = await invite();
      const result = await accept(token).expect(409);
      expect(result.body.error.code).toBe('TRANSFER_BUSY');
    },
  );

  it('serializes with an admitted write and prevents a stale owner from mutating after acceptance', async () => {
    const token = await invite();
    const connection = db.createQueryRunner();
    await connection.connect();
    await connection.query('SELECT pg_advisory_lock_shared(hashtextextended($1, 0))', [
      `project-owner:${projectId}`,
    ]);
    try {
      expect((await accept(token).expect(409)).body.error.code).toBe('TRANSFER_BUSY');
    } finally {
      await connection.query('SELECT pg_advisory_unlock_all()');
      await connection.release();
    }
    const previous = await db.getRepository(ProjectEntity).findOneByOrFail({ id: projectId });
    await accept(token).expect(201);
    const interceptor = app.app.get(OwnershipLockInterceptor);
    const fakeRequest = { method: 'PATCH', user: { id: owner.id }, project: previous };
    const context = { switchToHttp: () => ({ getRequest: () => fakeRequest }) };
    const handler = { handle: vi.fn<() => never>() };
    const { lastValueFrom } = await import('rxjs');
    await expect(
      lastValueFrom(interceptor.intercept(context as never, handler as never)),
    ).rejects.toThrow('Not Found');
    expect(handler.handle).not.toHaveBeenCalled();
  });

  it('does not roll back accepted ownership when post-commit notifications fail', async () => {
    const token = await invite();
    vi.spyOn(app.mail, 'send').mockRejectedValue(new Error('Mail offline'));
    vi.spyOn(app.app.get(EventBus), 'publish').mockRejectedValue(new Error('Events offline'));
    await accept(token).expect(201);
    expect((await db.getRepository(ProjectEntity).findOneByOrFail({ id: projectId })).userId).toBe(
      recipient.id,
    );
    expect(
      await app.app
        .get(ProjectTransfersService)
        .get(await db.getRepository(ProjectEntity).findOneByOrFail({ id: projectId })),
    ).toBeNull();
  });
  it('rejects self-transfer and projects blocked by moderation', async () => {
    expect(
      (
        await auth(request(server()).post(ownerUrl()), owner.accessToken)
          .send({ email: 'OWNER@example.com' })
          .expect(409)
      ).body.error.code,
    ).toBe('TRANSFER_SELF');
    await db.getRepository(ProjectEntity).update(projectId, { unpublishReason: 'TAKEDOWN' });
    expect(
      (
        await auth(request(server()).post(ownerUrl()), owner.accessToken)
          .send({ email: 'recipient@example.com' })
          .expect(409)
      ).body.error.code,
    ).toBe('TRANSFER_BLOCKED');
  });

  it.each(['deleted', 'suspended'] as const)(
    'does not complete when the sender or project becomes %s',
    async (state) => {
      const token = await invite();
      if (state === 'deleted') await db.getRepository(ProjectEntity).softDelete(projectId);
      else await db.getRepository(UserEntity).update(owner.id, { suspendedAt: new Date() });
      expect((await accept(token).expect(409)).body.error.code).toBe('TRANSFER_BLOCKED');
    },
  );

  it.each(['QUEUED', 'BUILDING'] as const)(
    'rejects acceptance while a deployment is %s',
    async (status) => {
      await deployment(status);
      const token = await invite();
      expect((await accept(token).expect(409)).body.error.code).toBe('TRANSFER_BUSY');
    },
  );

  it('waits for recipient publishing work before calculating its available live slots', async () => {
    const other = await projectFactory(db)({ userId: recipient.id });
    await deployment('BUILDING', null, other.id);
    const token = await invite();
    expect((await accept(token).expect(409)).body.error.code).toBe('TRANSFER_BUSY');
  });

  it('lets a Starter recipient take a project with a live store', async () => {
    const config = app.app.get(AppConfigService);
    const get = config.get.bind(config);
    vi.spyOn(config, 'get').mockImplementation((group: string) =>
      group === 'billing' ? { ...get('billing'), BILLING_ENABLED: true } : get(group as 'core'),
    );
    const live = await deployment('LIVE', {
      settings: DEFAULT_APP_SETTINGS,
      schema: AppSchemaSchema.parse({
        version: 1,
        collections: {
          products: {
            label: 'Products',
            kind: 'content',
            fields: { name: { type: 'text' } },
            rules: {},
          },
        },
      }),
    });
    await db
      .getRepository(ProjectEntity)
      .update(projectId, { status: 'PUBLISHED', activeDeploymentId: live.id });
    await db.getRepository(SubscriptionEntity).save({
      id: uuidv7(),
      userId: recipient.id,
      plan: 'starter',
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 86400000),
    });
    const token = await invite();
    // STORE-RETURN-PLAN SR0.1: Starter has the store too.
    const accepted = await accept(token).expect(201);
    expect(accepted.status).toBe(201);
  });
});
