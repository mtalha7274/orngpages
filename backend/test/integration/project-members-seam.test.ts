import type { ProjectRight } from '@repo/shared';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ENTITIES, ProjectLogEntryEntity, UserEntity } from '../../src/database/entities';
import { ProjectAccess } from '../../src/edition/ports';
import { FakeTeamAccess } from '../fakes/fake-team-access';
import { signUpVerified } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const EDITOR: ProjectRight[] = ['view', 'chat', 'edit'];

/** The chat ids a sessions list answered with. */
function ids(body: unknown): string[] {
  return (Array.isArray(body) ? body : (body as { items: unknown[] }).items).map(
    (session) => (session as { id: string }).id,
  );
}

/**
 * TEAMS-PLAN TM1.7: the core's seam with someone the project is shared with. The hosted memberships come in TM2; here
 * a fake `ProjectAccess` shares the project, so the core's guard, rights, chats and timeline are tested on their own.
 */
describe('a project shared with someone (TEAMS-PLAN TM1)', () => {
  const access = new FakeTeamAccess();
  let testApp: TestApp;
  let dataSource: DataSource;
  let ownerToken: string;
  let memberToken: string;
  let strangerToken: string;
  let memberId: string;
  let projectId: string;

  const as = (token: string) => {
    const server = testApp.app.getHttpServer();
    return {
      get: (path: string) =>
        request(server).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`),
      post: (path: string) =>
        request(server).post(`/api/v1${path}`).set('Authorization', `Bearer ${token}`),
      put: (path: string) =>
        request(server).put(`/api/v1${path}`).set('Authorization', `Bearer ${token}`),
    };
  };
  const share = (rights: ProjectRight[]) =>
    access.shares.set(`${projectId}:${memberId}`, new Set(rights));
  const memberEntries = () =>
    dataSource.getRepository(ProjectLogEntryEntity).find({ where: { projectId } });

  beforeAll(async () => {
    testApp = await createTestApp({ overrides: [[ProjectAccess, access]] });
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    access.dataSource = dataSource;
    await resetState(dataSource);

    ownerToken = (await signUpVerified(testApp, 'team-owner@example.com')).accessToken;
    const member = await signUpVerified(testApp, 'team-member@example.com');
    memberToken = member.accessToken;
    memberId = (member.response.body as { user: { id: string } }).user.id;
    strangerToken = (await signUpVerified(testApp, 'team-stranger@example.com')).accessToken;
    const created = await as(ownerToken)
      .post('/projects')
      .send({ name: 'Shared Site' })
      .expect(201);
    projectId = created.body.id as string;
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('shows the project to the member with their rights, and nothing to a stranger', async () => {
    share(EDITOR);
    const project = await as(memberToken).get(`/projects/${projectId}`).expect(200);
    expect(project.body.access).toEqual({ rights: EDITOR, ownerName: 'Pat' });
    const list = await as(memberToken).get('/projects').expect(200);
    expect(list.body.items).toEqual([]);
    expect(list.body.shared.map((item: { id: string }) => item.id)).toEqual([projectId]);
    await as(strangerToken).get(`/projects/${projectId}`).expect(404);
    const own = await as(ownerToken).get(`/projects/${projectId}`).expect(200);
    expect(own.body.access).toBeUndefined();
  });

  it("refuses what the member's rights don't open, with a 403 that says so", async () => {
    share(EDITOR);
    const publish = await as(memberToken).post(`/projects/${projectId}/deployments`);
    expect(publish.status).toBe(403);
    expect(publish.body.error.code).toBe('PROJECT_RIGHT');
    await as(memberToken).get(`/projects/${projectId}/app/secrets`).expect(403);
    // Owner-only: renaming the project.
    const server = testApp.app.getHttpServer();
    const rename = await request(server)
      .patch(`/api/v1/projects/${projectId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ name: 'Mine now' });
    expect(rename.status).toBe(403);
  });

  it('keeps each person to their own chats; the owner keeps the ones from before', async () => {
    share(EDITOR);
    const ownerChat = await as(ownerToken)
      .post(`/projects/${projectId}/sessions`)
      .send({ title: 'Owner chat' })
      .expect(201);
    const memberChat = await as(memberToken)
      .post(`/projects/${projectId}/sessions`)
      .send({ title: 'Member chat' })
      .expect(201);
    const ownerList = await as(ownerToken).get(`/projects/${projectId}/sessions`).expect(200);
    const memberList = await as(memberToken).get(`/projects/${projectId}/sessions`).expect(200);
    expect(ids(ownerList.body)).toContain(ownerChat.body.id);
    expect(ids(ownerList.body)).not.toContain(memberChat.body.id);
    expect(ids(memberList.body)).toEqual([memberChat.body.id]);
    await as(memberToken)
      .get(`/projects/${projectId}/sessions/${ownerChat.body.id as string}/messages`)
      .expect(404);
  });

  it("writes a member's secret change to the timeline with who did it; the owner's writes nothing", async () => {
    share([...EDITOR, 'secrets']);
    const before = (await memberEntries()).length;
    await as(ownerToken)
      .put(`/projects/${projectId}/app/secrets/OWNER_KEY`)
      .send({ value: 'owner-value' })
      .expect(200);
    expect((await memberEntries()).length).toBe(before);
    await as(memberToken)
      .put(`/projects/${projectId}/app/secrets/MEMBER_KEY`)
      .send({ value: 'member-value' })
      .expect(200);
    const entries = await memberEntries();
    const change = entries.find((entry) => entry.data?.memberChange === 'secret');
    expect(change).toMatchObject({
      author: 'SYSTEM',
      actorUserId: memberId,
      text: 'Added the secret MEMBER_KEY',
    });
    expect(JSON.stringify(entries)).not.toContain('member-value');
  });

  it('names the member on their timeline messages for the owner (TM3)', async () => {
    share(EDITOR);
    await as(memberToken)
      .post(`/projects/${projectId}/log/messages`)
      .send({ text: 'Please make the header blue' })
      .expect(201);
    const page = await as(ownerToken).get(`/projects/${projectId}/log`).expect(200);
    const message = (page.body.entries as { text: string; actorName?: string }[]).find(
      (entry) => entry.text === 'Please make the header blue',
    );
    expect(message?.actorName).toBe('A member');
  });

  it('a member who deleted their account shows as "Former member", and their chats stay theirs (TM6.2)', async () => {
    const former = await signUpVerified(testApp, 'team-former@example.com');
    const formerId = (former.response.body as { user: { id: string } }).user.id;
    access.shares.set(`${projectId}:${formerId}`, new Set(EDITOR));
    await as(former.accessToken)
      .post(`/projects/${projectId}/log/messages`)
      .send({ text: 'Swap the hero photo' })
      .expect(201);
    const chat = await as(former.accessToken)
      .post(`/projects/${projectId}/sessions`)
      .send({ title: 'Former chat' })
      .expect(201);
    access.shares.delete(`${projectId}:${formerId}`);
    await dataSource.getRepository(UserEntity).delete(formerId);

    const page = await as(ownerToken).get(`/projects/${projectId}/log`).expect(200);
    const message = (page.body.entries as { text: string; actorName?: string }[]).find(
      (entry) => entry.text === 'Swap the hero photo',
    );
    expect(message?.actorName).toBe('Former member');
    const ownerList = await as(ownerToken).get(`/projects/${projectId}/sessions`).expect(200);
    expect(ids(ownerList.body)).not.toContain(chat.body.id);
    expect(JSON.stringify(page.body)).not.toContain('team-former@example.com');
  });

  it('tells a paused member why, and still tells a stranger nothing (TM8.4)', async () => {
    access.shares.delete(`${projectId}:${memberId}`);
    access.pausedTeams.add(`${projectId}:${memberId}`);
    try {
      const paused = await as(memberToken).get(`/projects/${projectId}`).expect(403);
      expect(paused.body.error).toMatchObject({
        code: 'TEAM_PAUSED',
        details: { ownerName: 'Pat' },
      });
      await as(memberToken).get(`/projects/${projectId}/sessions`).expect(403);
      await as(strangerToken).get(`/projects/${projectId}`).expect(404);
    } finally {
      access.pausedTeams.delete(`${projectId}:${memberId}`);
    }
  });

  it('closes the project the moment the member is removed', async () => {
    share(EDITOR);
    await as(memberToken).get(`/projects/${projectId}`).expect(200);
    access.shares.delete(`${projectId}:${memberId}`);
    await as(memberToken).get(`/projects/${projectId}`).expect(404);
    const list = await as(memberToken).get('/projects').expect(200);
    expect(list.body.shared).toEqual([]);
  });
});
