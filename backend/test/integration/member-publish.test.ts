import type { ProjectRight } from '@repo/shared';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TokenService } from '../../src/auth/token.service';
import { CodeStoreService } from '../../src/code/code-store.service';
import {
  DeploymentEntity,
  ENTITIES,
  ProjectEntity,
  ProjectLogEntryEntity,
} from '../../src/database/entities';
import { ProjectAccess, ProjectTeamEvents } from '../../src/edition/ports';
import { NoProjectTeamEvents } from '../../src/edition/self-hosted';
import { DeploymentsService } from '../../src/publishing/deployments.service';
import { FakeTeamAccess } from '../fakes/fake-team-access';
import { projectFactory, sectionFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const DEVELOPER: ProjectRight[] = ['view', 'chat', 'edit', 'code', 'publish'];

/** Records each member publish the hosted product would email the owner about. */
class RecordingTeamEvents extends ProjectTeamEvents {
  readonly published: { projectId: string; actorUserId: string }[] = [];
  private readonly none = new NoProjectTeamEvents();

  deleted(): Promise<void> {
    return this.none.deleted();
  }

  movedInTx(): Promise<() => Promise<void>> {
    return this.none.movedInTx();
  }

  memberPublished(project: ProjectEntity, actorUserId: string): Promise<void> {
    this.published.push({ projectId: project.id, actorUserId });
    return Promise.resolve();
  }
}

/** TEAMS-PLAN TM7 (§9 S9, TM0.11): a member's publish, the owner's card and its Undo. */
describe("a member's publish (TEAMS-PLAN TM7)", () => {
  const access = new FakeTeamAccess();
  const teamEvents = new RecordingTeamEvents();
  let testApp: TestApp;
  let dataSource: DataSource;
  let deployments: DeploymentsService;
  let project: ProjectEntity;
  let ownerToken: string;
  let memberToken: string;
  let memberId: string;

  const post = (token: string, path: string) =>
    request(testApp.app.getHttpServer())
      .post(`/api/v1${path}`)
      .set('Authorization', `Bearer ${token}`);
  const fresh = () => dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id });
  const publishAs = async (actorUserId: string | null): Promise<string> => {
    const deployment = await deployments.create(await fresh(), 'OWNER', actorUserId);
    await deployments.runPublishJob(deployment.id);
    return deployment.id;
  };
  const undo = (token: string, deploymentId: string) =>
    post(token, `/projects/${project.id}/deployments/${deploymentId}/undo-member-publish`);

  beforeAll(async () => {
    testApp = await createTestApp({
      overrides: [
        [ProjectAccess, access],
        [ProjectTeamEvents, teamEvents],
      ],
    });
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    access.dataSource = dataSource;
    await resetState(dataSource);
    deployments = testApp.app.get(DeploymentsService);

    const owner = await userFactory(dataSource)();
    const member = await userFactory(dataSource)({ name: 'Sam' });
    memberId = member.id;
    project = await projectFactory(dataSource)({
      userId: owner.id,
      siteSettings: { businessName: 'Test Business', phone: '+15125550142', socials: {} },
    });
    for (const [order, type] of (['navbar', 'hero', 'footer'] as const).entries()) {
      await sectionFactory(dataSource)({ projectId: project.id, type, order }); // eslint-disable-line no-await-in-loop
    }
    await testApp.app.get(CodeStoreService).ensureCode(project.id);
    const tokens = testApp.app.get(TokenService);
    ownerToken = tokens.signAccessToken({ sub: owner.id, sid: uuidv7() });
    memberToken = tokens.signAccessToken({ sub: member.id, sid: uuidv7() });
    access.shares.set(`${project.id}:${memberId}`, new Set(DEVELOPER));
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it("can't undo a member's first publish: nothing was live before", async () => {
    const first = await publishAs(memberId);
    const refused = await undo(ownerToken, first);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('NO_PREVIOUS');
    expect((await fresh()).activeDeploymentId).toBe(first);
  });

  it("writes the owner's card, tells the hosted product, and Undo puts back what was live before", async () => {
    const ownerVersion = await publishAs(null);
    expect(teamEvents.published).toHaveLength(1);
    const memberVersion = await publishAs(memberId);
    expect(teamEvents.published).toHaveLength(2);
    expect(teamEvents.published[1]).toEqual({ projectId: project.id, actorUserId: memberId });

    const cards = await dataSource
      .getRepository(ProjectLogEntryEntity)
      .find({ where: { projectId: project.id } });
    const card = cards.find((entry) => entry.data.deploymentId === memberVersion);
    expect(card).toMatchObject({
      author: 'SYSTEM',
      actorUserId: memberId,
      data: { memberChange: 'publish', deploymentId: memberVersion },
    });
    // The owner's own publish writes no card.
    expect(cards.some((entry) => entry.data.deploymentId === ownerVersion)).toBe(false);

    const page = await request(testApp.app.getHttpServer())
      .get(`/api/v1/projects/${project.id}/log`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .expect(200);
    expect(page.body.liveDeploymentId).toBe(memberVersion);
    // TM7.3: a shared project's timeline shows even where connecting an AI doesn't.
    expect(page.body.team).toBe(true);

    // Only the owner can undo.
    expect((await undo(memberToken, memberVersion)).status).toBe(403);
    await undo(ownerToken, memberVersion).expect(204);
    expect((await fresh()).activeDeploymentId).toBe(ownerVersion);
    const rows = await dataSource.getRepository(DeploymentEntity).findBy({ projectId: project.id });
    const statusOf = (id: string) => rows.find((row) => row.id === id)?.status;
    expect(statusOf(ownerVersion)).toBe('LIVE');
    expect(statusOf(memberVersion)).toBe('SUPERSEDED');
    const notes = await dataSource
      .getRepository(ProjectLogEntryEntity)
      .find({ where: { projectId: project.id } });
    expect(notes.some((entry) => entry.data.publishUndone === memberVersion)).toBe(true);

    // Nothing left to undo: the member's version isn't live anymore.
    const again = await undo(ownerToken, memberVersion);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('NOT_LIVE');
  });

  it("refuses the owner's own publish, someone else's project and a bad id", async () => {
    const ownerVersion = await publishAs(null);
    expect((await undo(ownerToken, ownerVersion)).status).toBe(404);
    expect((await undo(ownerToken, 'not-a-uuid')).status).toBe(404);
    const stranger = await userFactory(dataSource)();
    const strangerToken = testApp.app
      .get(TokenService)
      .signAccessToken({ sub: stranger.id, sid: uuidv7() });
    expect((await undo(strangerToken, ownerVersion)).status).toBe(404);
    expect((await fresh()).activeDeploymentId).toBe(ownerVersion);
  });

  it('refuses once the site is unpublished', async () => {
    const memberVersion = await publishAs(memberId);
    await dataSource.getRepository(ProjectEntity).update(project.id, { status: 'UNPUBLISHED' });
    const refused = await undo(ownerToken, memberVersion);
    expect(refused.status).toBe(409);
    expect(refused.body.error.code).toBe('NOT_LIVE');
  });
});
