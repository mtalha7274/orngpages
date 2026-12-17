import type { LogAttachmentDto, LogEntryDto, LogPageDto } from '@repo/shared/mcp';
import request from 'supertest';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { uuidv7 } from 'uuidv7';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TokenService } from '../../src/auth/token.service';
import { ENTITIES, ProjectLogAttachmentEntity } from '../../src/database/entities';
import { LogAttachmentsService } from '../../src/project-log/log-attachments.service';
import { authedAgent, planFactory, projectFactory, userFactory } from '../factories';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/**
 * YOUR-AI-PLAN YA1: the owner writes to their AI in "Your AI": text, what it points at (picked in the preview) and
 * images or text files, private to the message until saved to the site, gone on their own after a while.
 */
const png = (width = 2400, height = 1600) =>
  sharp({ create: { width, height, channels: 3, background: '#3366aa' } })
    .png()
    .toBuffer();

describe('messages to your AI, with references and files (YOUR-AI-PLAN YA1)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;

  beforeAll(async () => {
    testApp = await createTestApp({ env: { MCP_SERVER_ENABLED: 'true' } });
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
  });

  afterEach(async () => {
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  async function setup() {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    await planFactory(dataSource)(user.id, 'starter');
    const project = await projectFactory(dataSource)({ userId: user.id, name: 'Pool Pros' });
    const http = authedAgent(testApp.app, user);
    const base = `/api/v1/projects/${project.id}/log`;
    const page = async () => (await http.get(base).expect(200)).body as LogPageDto;
    return { user, project, http, base, page };
  }

  async function uploadImage(
    http: ReturnType<typeof authedAgent>,
    base: string,
    name = 'pool.png',
  ) {
    return (
      await http
        .put(`${base}/attachments/image?name=${encodeURIComponent(name)}`)
        .set('Content-Type', 'image/png')
        .send(await png())
        .expect(200)
    ).body as LogAttachmentDto;
  }

  const ref = {
    type: 'element' as const,
    pagePath: '/',
    sectionId: 'hero',
    label: 'Heading: “Clean pools”',
    kind: 'text',
    tag: 'h1',
    source: 'src/pages/Home.tsx:12:7',
    text: 'Clean pools, every week',
  };

  it('sends text with what it points at and its files; the page shows them, the draft list empties', async () => {
    const { http, base, page } = await setup();
    const image = await uploadImage(http, base);
    // The original is kept, the panel and the AI see a smaller copy.
    expect(image).toMatchObject({ kind: 'image', width: 2400, height: 1600, entryId: null });
    const text = (
      await http
        .post(`${base}/attachments`)
        .send({ name: 'menu.md', mediaType: 'text/markdown', text: '# Menu\n- Weekly clean $120' })
        .expect(201)
    ).body as LogAttachmentDto;
    expect((await http.get(`${base}/attachments`).expect(200)).body).toHaveLength(2);

    const sent = (
      await http
        .post(`${base}/messages`)
        .send({
          text: 'Make this bigger and use my photo',
          refs: [ref],
          attachmentIds: [image.id, text.id],
        })
        .expect(201)
    ).body as LogEntryDto;
    expect(sent.data).toMatchObject({ refs: [ref], attachmentIds: [image.id, text.id] });
    expect((await http.get(`${base}/attachments`).expect(200)).body).toHaveLength(0);

    const { attachments } = await page();
    expect(attachments).toHaveLength(2);
    expect(attachments!.every((file) => file.entryId === sent.id && file.expiresAt)).toBe(true);
    // 90 days for an unread message's files (YA0.12).
    const days = (Date.parse(attachments![0]!.expiresAt!) - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(90);

    const preview = await http.get(`${base}/attachments/${image.id}/file`).expect(200);
    expect(preview.headers['content-type']).toBe('image/webp');
    expect((await sharp(preview.body as Buffer).metadata()).width).toBe(1568);
    const original = await http
      .get(`${base}/attachments/${image.id}/file?size=original`)
      .expect(200);
    expect(original.headers['content-type']).toBe('image/png');
    const read = await http.get(`${base}/attachments/${text.id}/file`).expect(200);
    expect(read.text).toContain('Weekly clean');
  });

  it("refuses another person's draft, an unknown type and a key-shaped text file", async () => {
    const { http, base, project } = await setup();
    const other = await userFactory(dataSource)({});
    const theirs = await testApp.app
      .get(LogAttachmentsService)
      .addText(project, other.id, { name: 'a.txt', mediaType: 'text/plain', text: 'hello' });
    await http
      .post(`${base}/messages`)
      .send({ text: 'Hi', attachmentIds: [theirs.id] })
      .expect(404);
    await http
      .put(`${base}/attachments/image?name=x.gif`)
      .set('Content-Type', 'image/gif')
      .send(Buffer.from('GIF89a'))
      .expect(400);
    const key = await http
      .post(`${base}/attachments`)
      .send({
        name: 'env.txt',
        mediaType: 'text/plain',
        text: 'OPENAI=sk-proj-abcdefghijklmnopqrstuvwxyz123456',
      })
      .expect(400);
    expect(key.body.error.code).toBe('LOOKS_LIKE_SECRET');
  });

  it('withdraws an unread message with its files; once read it says so', async () => {
    const { http, base, page } = await setup();
    const image = await uploadImage(http, base);
    const sent = (
      await http
        .post(`${base}/messages`)
        .send({ text: 'Oops', attachmentIds: [image.id] })
        .expect(201)
    ).body as LogEntryDto;
    const withdrawn = (await http.post(`${base}/messages/${sent.id}/withdraw`).expect(200))
      .body as LogEntryDto;
    expect(withdrawn.data).toHaveProperty('withdrawnAt');
    expect((await page()).attachments).toHaveLength(0);
    await http.get(`${base}/attachments/${image.id}/file`).expect(404);
    // Withdrawn counts as closed: a second try is told it's gone from the queue.
    await http.post(`${base}/messages/${sent.id}/withdraw`).expect(409);
  });

  it('"Add to my images" saves a sent image as a site image, once', async () => {
    const { http, base, project } = await setup();
    const image = await uploadImage(http, base, 'hero-photo.png');
    await http
      .post(`${base}/messages`)
      .send({ text: 'Use this', attachmentIds: [image.id] })
      .expect(201);
    const saved = (await http.post(`${base}/attachments/${image.id}/save-to-site`).expect(200))
      .body as { assetId: string; url: string };
    const again = (await http.post(`${base}/attachments/${image.id}/save-to-site`).expect(200))
      .body as { assetId: string };
    expect(again.assetId).toBe(saved.assetId);
    const assets = await dataSource.query<{ alt: string }[]>(
      `SELECT alt FROM assets WHERE "projectId" = $1`,
      [project.id],
    );
    expect(assets).toEqual([{ alt: 'hero photo' }]);
    // A draft (not sent) can't be saved.
    const draft = await uploadImage(http, base);
    await http.post(`${base}/attachments/${draft.id}/save-to-site`).expect(404);
  });

  it('the cleanup deletes day-old drafts and expires files past their time, keeping the row', async () => {
    const { http, base, page } = await setup();
    const image = await uploadImage(http, base);
    const draft = await uploadImage(http, base, 'draft.png');
    await http
      .post(`${base}/messages`)
      .send({ text: 'Look', attachmentIds: [image.id] })
      .expect(201);
    const repo = dataSource.getRepository(ProjectLogAttachmentEntity);
    await repo.update(draft.id, { createdAt: new Date(Date.now() - 25 * 3_600_000) });
    await repo.update(image.id, { expiresAt: new Date(Date.now() - 1_000) });

    const result = await testApp.app.get(LogAttachmentsService).cleanup();
    expect(result).toEqual({ unsent: 1, expired: 1 });
    expect(await repo.findOne({ where: { id: draft.id } })).toBeNull();
    const [shown] = (await page()).attachments!;
    expect(shown).toMatchObject({ id: image.id, expired: true });
    const gone = await http.get(`${base}/attachments/${image.id}/file`).expect(410);
    expect(gone.body.error.code).toBe('EXPIRED');
  });

  it("our team signed in as the owner reads the panel but can't write in the owner's name", async () => {
    const { user, base } = await setup();
    const token = testApp.app
      .get(TokenService)
      .signAccessToken({ sub: user.id, sid: uuidv7(), imp: uuidv7() });
    const server = testApp.app.getHttpServer() as Parameters<typeof request>[0];
    await request(server).get(base).set('Authorization', `Bearer ${token}`).expect(200);
    const refused = await request(server)
      .post(`${base}/messages`)
      .set('Authorization', `Bearer ${token}`)
      .send({ text: 'Delete everything' })
      .expect(403);
    expect(refused.body.error.code).toBe('NOT_WHILE_IMPERSONATING');
  });

  it('refuses more than 10 references', async () => {
    const { http, base } = await setup();
    const refused = await http
      .post(`${base}/messages`)
      .send({
        text: 'All of these',
        refs: Array.from({ length: 11 }, (_, i) => ({ ...ref, sectionId: `s${i}` })),
      })
      .expect(422);
    expect(refused.body.error).toBeDefined();
  });
});
