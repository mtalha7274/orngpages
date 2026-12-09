import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiSettingsService } from '../../src/ai-settings/ai-settings.service';
import { AppConfigService } from '../../src/config/app-config.service';
import { ENTITIES } from '../../src/database/entities';
import { createTestApp, type TestApp } from '../test-app';
import { closeResetStateConnection, resetState } from './reset';

/** AI-SETTINGS-PLAN AM1: the admin's AI values over the env, checked before they're saved, and reset. */
describe('AI settings in the admin', () => {
  let testApp: TestApp;
  let dataSource: DataSource;
  let settings: AiSettingsService;
  let config: AppConfigService;

  beforeAll(async () => {
    testApp = await createTestApp();
    dataSource = new DataSource({
      type: 'postgres',
      url: process.env.DATABASE_URL,
      entities: ENTITIES,
    });
    await dataSource.initialize();
    await resetState(dataSource);
    settings = testApp.app.get(AiSettingsService);
    config = testApp.app.get(AppConfigService);
    await settings.load();
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    await resetState(dataSource);
    await settings.load();
    await dataSource.destroy();
    await testApp.close();
    await closeResetStateConnection();
  });

  it('lays a saved value over the env at once, and Reset brings the default back', async () => {
    const env = config.envValue('AI_MAX_STEPS');
    await settings.set('AI_MAX_STEPS', '31', 'admin@example.com');
    expect(config.get('ai').AI_MAX_STEPS).toBe(31);
    const listed = (await settings.list()).settings.find((row) => row.key === 'AI_MAX_STEPS');
    expect(listed).toMatchObject({ value: '31', defaultValue: env, overridden: true });

    await settings.reset('AI_MAX_STEPS');
    expect(config.get('ai').AI_MAX_STEPS).toBe(Number(env));
  });

  it("refuses what the env wouldn't take, and settings that aren't the admin's", async () => {
    await expect(settings.set('AI_COMPACT_AT', '3', null)).rejects.toMatchObject({ status: 400 });
    await expect(settings.set('AI_REASONING_EFFORT', 'max', null)).rejects.toMatchObject({
      status: 400,
    });
    await expect(settings.set('AI_PLANNER', 'maybe', null)).rejects.toMatchObject({ status: 400 });
    await expect(settings.set('AI_API_KEY', 'sk-x', null)).rejects.toMatchObject({ status: 404 });
    await expect(settings.set('AI_MODEL_EMBEDDING', 'x/y', null)).rejects.toMatchObject({
      status: 404,
    });
    expect((await settings.list()).envOnly.map((item) => item.key)).toContain('AI_FAKE_MODEL');
  });

  it("takes a model OpenRouter lists, and refuses one it doesn't", async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({ data: [{ id: 'x-ai/grok-4.3' }, { id: 'z-ai/glm-5.3' }] }),
    );
    await expect(settings.set('AI_MODEL_BUILD', 'x-ai/grok-4.33', null)).rejects.toMatchObject({
      status: 400,
    });
    await settings.set('AI_MODEL_BUILD', 'x-ai/grok-4.3', null);
    expect(config.get('ai').AI_MODEL_BUILD).toBe('x-ai/grok-4.3');
    await settings.set('AI_MODEL_CAPABLE_FALLBACK', 'none', null);
    expect(config.get('ai').AI_MODEL_CAPABLE_FALLBACK).toBe('none');
    await settings.reset('AI_MODEL_BUILD');
    await settings.reset('AI_MODEL_CAPABLE_FALLBACK');
  });
});
