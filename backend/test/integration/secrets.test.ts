import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { ENTITIES, SiteSecretEntity } from '../../src/database/entities';
import { signUpVerified } from './sign-up';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** APP-INTENT-PLAN AD16: owners' own secrets: stored encrypted, listed by name and hint, never returned. */
describe('project secrets (AD16)', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let token: string;
  let base: string;
  const VALUE = 'mc-0123456789abcdef-us21';

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    token = (await signUpVerified(testApp, 'secrets-owner@example.com')).accessToken;
    const project = await request(testApp.app.getHttpServer())
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Newsletter' })
      .expect(201);
    base = `/api/v1/projects/${project.body.id as string}/app/secrets`;
  });

  afterAll(async () => {
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  const call = (method: 'get' | 'put' | 'delete', path = '') => {
    const client = request(testApp.app.getHttpServer());
    return client[method](`${base}${path}`).set('Authorization', `Bearer ${token}`);
  };

  it('saves an owner secret encrypted and only ever shows its hint', async () => {
    const saved = await call('put', '/MAILCHIMP_API_KEY')
      .send({ value: VALUE, group: 'Mailchimp', description: 'For the newsletter form' })
      .expect(200);
    expect(saved.body.hint).toBe('••••us21');

    const list = await call('get').expect(200);
    expect(JSON.stringify(list.body)).not.toContain(VALUE);
    expect(list.body).toEqual([
      expect.objectContaining({
        name: 'MAILCHIMP_API_KEY',
        group: 'Mailchimp',
        description: 'For the newsletter form',
        hint: '••••us21',
        managed: false,
      }),
    ]);
    const row = await dataSource
      .getRepository(SiteSecretEntity)
      .findOneByOrFail({ name: 'MAILCHIMP_API_KEY' });
    expect(row.ciphertext.toString('utf8')).not.toContain(VALUE);
  });

  it('changes the group without a value, and needs a value for a new secret', async () => {
    await call('put', '/MAILCHIMP_API_KEY').send({ group: 'Email' }).expect(200);
    const list = await call('get').expect(200);
    expect(list.body[0].group).toBe('Email');
    await call('put', '/NEW_TOKEN').send({ group: 'Other' }).expect(400);
  });

  it("refuses Stripe's managed names and lower-case names", async () => {
    const managed = await call('put', '/stripe_key').send({ value: 'rk_test_x' }).expect(400);
    expect(managed.body.error.code).toBe('INVALID_SECRET_NAME');
    await call('delete', '/stripe_key').expect(404);
  });

  it('deletes an owner secret', async () => {
    await call('delete', '/MAILCHIMP_API_KEY').expect(204);
    expect((await call('get').expect(200)).body).toEqual([]);
  });
});
