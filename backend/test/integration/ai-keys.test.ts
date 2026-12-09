import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AiKeyEntity, AiUsageEntity, ENTITIES } from '../../src/database/entities';
import { signUpVerified } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** AI-KEYS-PLAN AK2, AK4, AK5: an owner's AI keys, the OpenAI-compatible door, and what each call records. */
describe('AI keys (AK)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let token: string;
  let projectId: string;
  let secret: string;
  let keyId: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    token = (await signUpVerified(testApp, 'ai-keys-owner@example.com')).accessToken;
    const project = await request(testApp.app.getHttpServer())
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Quiz' })
      .expect(201);
    projectId = project.body.id as string;
    await dataSource.query(`UPDATE projects SET capabilities = ARRAY['ai'] WHERE id = $1`, [
      projectId,
    ]);
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  const http = () => request(testApp.app.getHttpServer());
  const owner = (method: 'get' | 'post' | 'patch' | 'delete', path = '') => {
    const client = http();
    return client[method](`/api/v1/projects/${projectId}/ai${path}`).set(
      'Authorization',
      `Bearer ${token}`,
    );
  };
  const complete = (body: object, key = secret) =>
    http().post('/api/v1/ai/chat/completions').set('Authorization', `Bearer ${key}`).send(body);

  it('shows the site key and makes a secret key shown once', async () => {
    const state = await owner('get').expect(200);
    expect(state.body.on).toBe(true);
    expect(state.body.keys).toEqual([expect.objectContaining({ kind: 'site', prefix: null })]);
    expect(state.body.baseUrl).toMatch(/\/api\/v1\/ai$/);

    const created = await owner('post', '/keys')
      .send({ name: 'Zapier', monthlyCapCredits: 5 })
      .expect(201);
    secret = created.body.secret as string;
    keyId = created.body.key.id as string;
    expect(secret).toMatch(/^opk_test_[A-Za-z0-9]{32}$/);
    const after = await owner('get').expect(200);
    expect(JSON.stringify(after.body)).not.toContain(secret);
    expect(after.body.keys[1]).toMatchObject({
      name: 'Zapier',
      prefix: secret.slice(0, 13),
      monthlyCapCredits: 5,
    });
  });

  it('answers in OpenAI’s shape and records the call against the key', async () => {
    testApp.llm.clear();
    testApp.llm.enqueueText('Hello there');
    const answer = await complete({ messages: [{ role: 'user', content: 'Hi' }] }).expect(200);
    expect(answer.body).toMatchObject({
      object: 'chat.completion',
      model: 'default',
      choices: [{ message: { role: 'assistant', content: 'Hello there' }, finish_reason: 'stop' }],
    });
    expect(testApp.llm.calls[0]).toMatchObject({ purpose: 'app' });
    const usage = await dataSource.getRepository(AiUsageEntity).findOneByOrFail({ aiKeyId: keyId });
    expect(usage).toMatchObject({ purpose: 'app', projectId });
    const key = await dataSource.getRepository(AiKeyEntity).findOneByOrFail({ id: keyId });
    expect(key.calls).toBe(1);
  });

  it('refuses browsers, unknown keys, tools and other models', async () => {
    const browser = await complete({ messages: [{ role: 'user', content: 'Hi' }] })
      .set('Origin', 'https://example.com')
      .expect(403);
    expect(browser.body.error.code).toBe('browser_origin');
    const wrong = await complete(
      { messages: [{ role: 'user', content: 'Hi' }] },
      'opk_test_nope',
    ).expect(401);
    expect(wrong.body.error).toMatchObject({ type: 'authentication_error', code: 'invalid_key' });
    await complete({ messages: [{ role: 'user', content: 'Hi' }], tools: [] }).expect(400);
    await complete({ messages: [{ role: 'user', content: 'Hi' }], model: 'gpt-5' }).expect(400);
  });

  it('stops a paused key at once, and a revoked one for good', async () => {
    await owner('patch', `/keys/${keyId}`).send({ paused: true }).expect(200);
    const paused = await complete({ messages: [{ role: 'user', content: 'Hi' }] }).expect(403);
    expect(paused.body.error.code).toBe('key_paused');
    await owner('delete', `/keys/${keyId}`).expect(204);
    await complete({ messages: [{ role: 'user', content: 'Hi' }] }).expect(401);
  });

  it('refuses calls once AI is off for the project', async () => {
    const created = await owner('post', '/keys').send({ name: 'Script' }).expect(201);
    await dataSource.query(`UPDATE projects SET capabilities = '{}' WHERE id = $1`, [projectId]);
    const off = await complete(
      { messages: [{ role: 'user', content: 'Hi' }] },
      created.body.secret,
    ).expect(403);
    expect(off.body.error.code).toBe('ai_off');
  });
});
