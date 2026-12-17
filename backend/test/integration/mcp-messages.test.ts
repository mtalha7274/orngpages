import type { Client } from '@modelcontextprotocol/client';
import type { LogAttachmentDto, LogEntryDto, LogPageDto } from '@repo/shared/mcp';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES, type UserEntity } from '../../src/database/entities';
import { authedAgent, planFactory, projectFactory, userFactory } from '../factories';
import { callTool, mcpClient } from '../mcp/mcp-client';
import { connect } from '../mcp/oauth-flow';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

const png = (background = '#3366aa') =>
  sharp({ create: { width: 2400, height: 1600, channels: 3, background } })
    .png()
    .toBuffer();

/**
 * YOUR-AI-PLAN YA2: the owner's messages reach their AI with what they point at and their files. The AI opens a file
 * (an image block, or text in pages), saves a photo meant for the site, and can't link a private attachment.
 */
describe('messages with references and files, over MCP (YOUR-AI-PLAN YA2)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  const clients: Client[] = [];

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
    await Promise.all(clients.splice(0).map((client) => client.close().catch(() => undefined)));
    await resetState(dataSource);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  async function app(user: UserEntity, projectId: string) {
    const { tokens } = await connect(testApp.app, user, { projectIds: [projectId] });
    const client = await mcpClient(testApp.app, tokens.access_token);
    clients.push(client);
    return client;
  }

  async function setup() {
    const user = await userFactory(dataSource)({ features: ['mcp'] });
    await planFactory(dataSource)(user.id, 'starter');
    const project = await projectFactory(dataSource)({ userId: user.id, name: 'Pool Pros' });
    const client = await app(user, project.id);
    const http = authedAgent(testApp.app, user);
    const base = `/api/v1/projects/${project.id}/log`;
    return { user, project, client, http, base };
  }

  async function attachImage(http: ReturnType<typeof authedAgent>, base: string, name: string) {
    return (
      await http
        .put(`${base}/attachments/image?name=${name}`)
        .set('Content-Type', 'image/png')
        .send(await png())
        .expect(200)
    ).body as LogAttachmentDto;
  }

  it('read_messages gives refs and files; read_attachment shows the image and pages the text', async () => {
    const { project, client, http, base } = await setup();
    const image = await attachImage(http, base, 'broken-footer.png');
    const notes = (
      await http
        .post(`${base}/attachments`)
        .send({ name: 'notes.md', mediaType: 'text/markdown', text: `${'a'.repeat(50_000)}TAIL` })
        .expect(201)
    ).body as LogAttachmentDto;
    const ref = {
      type: 'element',
      pagePath: '/',
      sectionId: 'hero',
      label: 'Heading',
      source: 'src/pages/Home.tsx:3:5',
      text: 'Welcome',
    };
    await http
      .post(`${base}/messages`)
      .send({
        text: 'The footer looks broken, see the screenshot',
        refs: [ref],
        attachmentIds: [image.id, notes.id],
      })
      .expect(201);

    const read = await callTool(client, 'read_messages', { projectId: project.id });
    const [message] = read.body.messages as {
      refs: Record<string, unknown>[];
      attachments: { attachmentId: string; kind: string; name: string }[];
    }[];
    expect(message!.refs).toHaveLength(1);
    expect(message!.attachments.map((file) => [file.kind, file.name])).toEqual([
      ['image', 'broken-footer.png'],
      ['text', 'notes.md'],
    ]);

    const raw = (await client.callTool({
      name: 'read_attachment',
      arguments: { projectId: project.id, attachmentId: image.id },
    })) as { content: { type: string; mimeType?: string; data?: string }[] };
    const block = raw.content.find((part) => part.type === 'image')!;
    expect(block.mimeType).toBe('image/webp');
    expect((await sharp(Buffer.from(block.data!, 'base64')).metadata()).width).toBe(1568);

    const first = await callTool(client, 'read_attachment', {
      projectId: project.id,
      attachmentId: notes.id,
    });
    expect((first.body.text as string).length).toBe(50_000);
    const second = await callTool(client, 'read_attachment', {
      projectId: project.id,
      attachmentId: notes.id,
      cursor: first.body.nextCursor,
    });
    expect(second.body).toMatchObject({ text: 'TAIL', nextCursor: null });

    // Reading the message starts its files' 30 days (YA0.12).
    const shown = ((await http.get(base).expect(200)).body as LogPageDto).attachments!;
    const days = (Date.parse(shown[0]!.expiresAt!) - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
  });

  it('a ref whose file changed after the owner picked it is marked changedSince', async () => {
    const { project, client, http, base } = await setup();
    const listed = await callTool(client, 'list_files', { projectId: project.id });
    const page = (listed.body.files as { path: string; kind: string }[]).find(
      (file) => file.kind === 'page',
    )!;
    // The owner picks while the preview shows this version.
    const first = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/components/Note.tsx',
      content: 'export default function Note() {\n  return <p>Hi</p>;\n}\n',
      expectedSha: null,
    });
    const pickedAt = first.body.versionId as string;
    const read = await callTool(client, 'read_files', {
      projectId: project.id,
      paths: [page.path],
    });
    const file = (read.body.files as { content: string; sha: string }[])[0]!;
    const saved = await callTool(client, 'write_file', {
      projectId: project.id,
      path: page.path,
      content: `${file.content}\n// changed\n`,
      expectedSha: file.sha,
    });
    expect(saved.isError).toBe(false);
    const ref = (versionId: string) => ({
      type: 'section',
      pagePath: '/',
      sectionId: 'hero',
      label: 'Hero',
      source: `${page.path}:1:1`,
      versionId,
    });
    await http
      .post(`${base}/messages`)
      .send({ text: 'Fix these', refs: [ref(pickedAt), ref(saved.body.versionId as string)] })
      .expect(201);
    const messages = (await callTool(client, 'read_messages', { projectId: project.id })).body
      .messages as { refs: { changedSince?: boolean }[] }[];
    expect(messages[0]!.refs.map((r) => r.changedSince === true)).toEqual([true, false]);
  });

  it('save_attachment_to_site gives an address the site can use; the private one is refused', async () => {
    const { project, client, http, base } = await setup();
    const photo = await attachImage(http, base, 'team-photo.png');
    const sent = (
      await http
        .post(`${base}/messages`)
        .send({ text: 'Put this on the About page', attachmentIds: [photo.id] })
        .expect(201)
    ).body as LogEntryDto;
    expect(sent.id).toBeTruthy();
    await callTool(client, 'read_messages', { projectId: project.id });

    const saved = await callTool(client, 'save_attachment_to_site', {
      projectId: project.id,
      attachmentId: photo.id,
    });
    expect(saved.isError).toBe(false);
    const url = saved.body.url as string;
    expect(url).toContain(`/assets/${project.id}/`);
    expect(url).not.toContain('/_log/');
    // The same storage, the private folder: the code store refuses it (YA2.4).
    const assetsBase = testApp.app.get(AppConfigService).get('storage').ASSETS_PUBLIC_BASE_URL;
    const privateLink = `${assetsBase}/assets/${project.id}/_log/${photo.id}/preview.webp`;
    const refused = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/components/Team.tsx',
      content: `export default function Team() {\n  return <img src="${privateLink}" alt="Team" />;\n}\n`,
      expectedSha: null,
    });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.body)).toContain('save_attachment_to_site');

    const used = await callTool(client, 'write_file', {
      projectId: project.id,
      path: 'src/components/Team.tsx',
      content: `export default function Team() {\n  return <img src="${url}" alt="Team" />;\n}\n`,
      expectedSha: null,
    });
    expect(used.isError).toBe(false);
    const page = (await http.get(base).expect(200)).body as LogPageDto;
    expect(page.attachments![0]!.savedToSite?.assetId).toBe(saved.body.assetId);
  });

  it('an attachment of a withdrawn or unknown message is not found', async () => {
    const { project, client, http, base } = await setup();
    const image = await attachImage(http, base, 'x.png');
    const sent = (
      await http
        .post(`${base}/messages`)
        .send({ text: 'Never mind', attachmentIds: [image.id] })
        .expect(201)
    ).body as LogEntryDto;
    await http.post(`${base}/messages/${sent.id}/withdraw`).expect(200);
    const gone = await callTool(client, 'read_attachment', {
      projectId: project.id,
      attachmentId: image.id,
    });
    expect(gone.isError).toBe(true);
    expect((gone.body.error as { code: string }).code).toBe('NOT_FOUND');
    // Withdrawn messages aren't handed to the AI.
    const read = await callTool(client, 'read_messages', { projectId: project.id });
    expect(read.body.messages).toEqual([]);
  });
});
