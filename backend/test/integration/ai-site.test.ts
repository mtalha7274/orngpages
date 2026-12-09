import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import { AppConfigService } from '../../src/config/app-config.service';
import { AiUsageEntity, ENTITIES } from '../../src/database/entities';
import { previewHostSuffix, previewLabel, previewSecret } from '../../src/preview/preview-token';
import { signUpVerified } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** AI-KEYS-PLAN AK3: a site's own AI tasks through `POST /_api/v1/ai/:task`, on its preview host. */
describe('AI tasks on a site (AK3)', () => {
  let testApp: TestApp;
  let db: DataSource;
  let projectId: string;
  let host: string;
  let previous: string | undefined;

  beforeAll(async () => {
    previous = process.env.INTERACTIVE_APPS_ENABLED;
    process.env.INTERACTIVE_APPS_ENABLED = 'true';
    testApp = await createTestApp();
    db = new DataSource({ type: 'postgres', url: process.env.DATABASE_URL, entities: ENTITIES });
    await db.initialize();
    await resetState(db);
    const owner = await signUpVerified(testApp, 'ai-site-owner@example.com');
    const project = await request(testApp.app.getHttpServer())
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${owner.accessToken}`)
      .send({ name: 'Pools' })
      .expect(201);
    projectId = project.body.id as string;
    await db.query(`UPDATE projects SET capabilities = ARRAY['ai'] WHERE id = $1`, [projectId]);
    const ai = {
      version: 1,
      tasks: {
        poolAdvice: {
          instructions: 'Say what is likely wrong with the pool and what to do.',
          input: { text: { maxChars: 200 }, image: true },
        },
        describe: {
          instructions: 'Name the item.',
          input: { text: { maxChars: 100 } },
          output: { fields: { title: 'string' } },
        },
      },
    };
    await db.query(
      `INSERT INTO project_files ("projectId", path, content, "versionId", "updatedAt") VALUES ($1, 'app/ai.json', $2, $3, now())`,
      [projectId, JSON.stringify(ai), uuidv7()],
    );
    const config = testApp.app.get(AppConfigService);
    host = `${previewLabel(projectId, previewSecret(config)).label}${previewHostSuffix(config)}`;
  });

  afterAll(async () => {
    if (previous === undefined) delete process.env.INTERACTIVE_APPS_ENABLED;
    else process.env.INTERACTIVE_APPS_ENABLED = previous;
    await db.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  const call = (task: string, body: object, origin = `http://${host}`) =>
    request(testApp.app.getHttpServer())
      .post(`/_api/v1/ai/${task}`)
      .set('Host', host)
      .set('Origin', origin)
      .set('X-Orngpages-App', '1')
      .send(body);

  it('runs a text task with a photo, and records it against the site key', async () => {
    testApp.llm.clear();
    testApp.llm.enqueueText('Green water: shock it and run the filter for a day.');
    const photo = 'data:image/png;base64,iVBORw0KGgo=';
    const answer = await call('poolAdvice', { text: 'It looks green', image: photo }).expect(200);
    expect(answer.body.result).toContain('shock it');
    const sent = testApp.llm.calls[0]!;
    expect(sent.purpose).toBe('app');
    expect(JSON.stringify(sent.messages[0])).toContain('what is likely wrong');
    expect(sent.messages.at(-1)!.content).toEqual([
      { type: 'text', text: 'It looks green' },
      { type: 'image', url: photo },
    ]);
    const usage = await db.getRepository(AiUsageEntity).findOneByOrFail({ aiTask: 'poolAdvice' });
    expect(usage).toMatchObject({ projectId, purpose: 'app' });
  });

  it('answers a fields task with the object', async () => {
    testApp.llm.clear();
    testApp.llm.enqueueStructured({ title: 'Blue mug' });
    const answer = await call('describe', { text: 'a blue mug' }).expect(200);
    expect(answer.body.result).toEqual({ title: 'Blue mug' });
  });

  it('refuses another origin, unknown tasks and undeclared inputs', async () => {
    await call('poolAdvice', { text: 'hi' }, 'https://elsewhere.example').expect(403);
    const missing = await call('nope', { text: 'hi' }).expect(404);
    expect(missing.body.error.code).toBe('task_not_found');
    const extra = await call('describe', { image: 'data:image/png;base64,iVBORw0KGgo=' }).expect(
      400,
    );
    expect(extra.body.error.message).toContain('takes no photo');
  });

  it('stops while the site key is paused', async () => {
    await db.query(
      `UPDATE ai_keys SET "pausedAt" = now() WHERE "projectId" = $1 AND kind = 'site'`,
      [projectId],
    );
    const paused = await call('poolAdvice', { text: 'hi' }).expect(403);
    expect(paused.body.error.code).toBe('key_paused');
  });
});
