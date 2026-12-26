import type { ProjectRight } from '@repo/shared';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  AgentSessionEntity,
  AssetEntity,
  CodeVersionEntity,
  ProjectEntity,
} from '../../src/database/entities';
import { TokenService } from '../../src/auth/token.service';
import { ProjectAccess } from '../../src/edition/ports';
import { agentWorld } from '../agent-world';
import { userFactory } from '../factories';
import { FakeTeamAccess } from '../fakes/fake-team-access';

const message = (attachmentAssetIds: string[]) => ({
  message: {
    id: uuidv7(),
    text: 'What do you think of this?',
    sectionRefs: [],
    attachmentAssetIds,
  },
  idempotencyKey: uuidv7(),
  clientTimezone: 'UTC',
});

/** What a run and its forms may reach: this project's images, this person's chats, and what they may change. */
describe('what the chat reaches for the person in it', () => {
  const access = new FakeTeamAccess();
  const world = agentWorld(() => ({ overrides: [[ProjectAccess, access]] }));
  const lastPrompt = () => JSON.stringify(world.testApp.models.prompts.at(-1));

  beforeEach(() => {
    access.dataSource = world.dataSource;
    access.shares.clear();
  });

  async function member(project: ProjectEntity, rights: ProjectRight[] = ['view', 'chat', 'edit']) {
    const user = await userFactory(world.dataSource)();
    access.shares.set(`${project.id}:${user.id}`, new Set(rights));
    return user;
  }

  const as = (userId: string, path: string) =>
    request(world.testApp.app.getHttpServer())
      .post(`/api/v1/projects/${path}`)
      .set(
        'Authorization',
        `Bearer ${world.testApp.app.get(TokenService).signAccessToken({ sub: userId, sid: uuidv7() })}`,
      );

  it('gives the model this project’s images only', async () => {
    const mine = await world.setUp();
    const theirs = await world.setUp();
    const assets = world.dataSource.getRepository(AssetEntity);
    // Still processing, so the model gets a line about each instead of its picture.
    const photo = (projectId: string, mimeType: string) =>
      assets.save(
        assets.create({
          id: uuidv7(),
          projectId,
          kind: 'UPLOAD',
          status: 'PENDING',
          url: '',
          mimeType,
          variants: [],
          palette: [],
        }),
      );
    const own = await photo(mine.project.id, 'image/webp');
    const other = await photo(theirs.project.id, 'image/gif');
    const session = await mine.client.createSession();
    world.testApp.models.enqueueText('Nice photo.');
    const sent = await as(mine.user.id, `${mine.project.id}/sessions/${session.id}/messages`)
      .send(message([own.id, other.id]))
      .expect(202);
    await world.status((sent.body as { runId: string }).runId, 'COMPLETED');
    expect(lastPrompt()).toContain('still processing: image/webp');
    expect(lastPrompt()).toContain(`${other.id} is no longer available`);
    expect(lastPrompt()).not.toContain('image/gif');
  });

  it('refuses an image id that isn’t one, instead of failing the run', async () => {
    const { user, project, client } = await world.setUp();
    const session = await client.createSession();
    const sent = await as(user.id, `${project.id}/sessions/${session.id}/messages`).send(
      message(['not-an-id']),
    );
    expect(sent.status).toBe(422);
  });

  it('names a person’s own other chats only: another’s changes show without its title', async () => {
    const { project, client } = await world.setUp();
    const someone = await member(project);
    const sessions = world.dataSource.getRepository(AgentSessionEntity);
    const talk = async (who: typeof client, title: string, summary: string) => {
      const session = await who.createSession();
      world.testApp.models.enqueueText('Hi.');
      const sent = await who.submit(session.id, 'Hello there, what can you do?');
      await world.status(sent.runId!, 'COMPLETED');
      await sessions.update(session.id, { title, titleSource: 'OWNER' });
      const versions = world.dataSource.getRepository(CodeVersionEntity);
      await versions.save(
        versions.create({
          id: uuidv7(),
          projectId: project.id,
          runId: sent.runId!,
          source: 'AI',
          summary,
          files: [],
          contentVersion: 1,
        }),
      );
      return session;
    };
    const theirs = world.as(someone.id, project.id);
    await talk(client, 'Firing Bob', 'Changed the team page');
    await talk(theirs, 'My first try', 'Changed the menu');
    const session = await theirs.createSession();
    world.testApp.models.enqueueText('Sure.');
    const sent = await theirs.submit(session.id, 'What changed lately?');
    await world.status(sent.runId!, 'COMPLETED');
    expect(lastPrompt()).toContain("In someone else's chat: Changed the team page");
    expect(lastPrompt()).toContain('My first try');
    expect(lastPrompt()).not.toContain('Firing Bob');
  });

  it('saves the store’s bank details for the owner only', async () => {
    const { user, project } = await world.setUp();
    const someone = await member(project);
    const form = {
      title: 'Getting paid',
      fields: [
        { key: 'bankDetails', label: 'Bank details', type: 'text' },
        { key: 'phone', label: 'Phone', type: 'phone' },
      ],
      values: { bankDetails: 'IBAN PK00 1234', phone: '555 010 0142' },
    };
    const store = async () =>
      JSON.stringify(
        (await world.dataSource.getRepository(ProjectEntity).findOneByOrFail({ id: project.id }))
          .storeSettings,
      );
    const asMember = await as(someone.id, `${project.id}/details`).send(form).expect(200);
    expect((asMember.body as { answer: { saved: string[] } }).answer.saved).toEqual(['phone']);
    expect(await store()).not.toContain('IBAN');
    await as(user.id, `${project.id}/details`).send(form).expect(200);
    expect(await store()).toContain('IBAN PK00 1234');
  });
});
