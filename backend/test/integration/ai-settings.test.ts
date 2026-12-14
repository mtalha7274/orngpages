import { DataSource } from 'typeorm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AiSettingsService } from '../../src/ai-settings/ai-settings.service';
import { registerAiSettings } from '../../src/ai-settings/catalogs';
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

  it("keeps another product's settings on its own page, each over its own env group", async () => {
    await expect(settings.list('bot')).rejects.toMatchObject({ status: 404 });
    const forget = registerAiSettings({
      product: 'bot',
      tabs: [{ id: 'all', label: 'All', groups: ['answers'] }],
      groups: [{ id: 'answers', title: 'Answers', help: 'How the bot answers.' }],
      settings: [
        {
          key: 'AI_REASONING_EFFORT_ASSISTANT',
          group: 'answers',
          label: 'Effort',
          help: '',
          kind: 'effort',
        },
        {
          key: 'ASSISTANT_ENABLED',
          group: 'answers',
          label: 'On',
          help: '',
          kind: 'switch',
          envGroup: 'assistant',
        },
      ],
      envOnly: ['AI_MODEL_EMBEDDING'],
      envOnlyNote: 'Env only.',
    });
    try {
      expect(() =>
        registerAiSettings({
          product: 'pages',
          tabs: [],
          groups: [],
          settings: [{ key: 'ASSISTANT_ENABLED', group: 'x', label: '', help: '', kind: 'switch' }],
          envOnly: [],
          envOnlyNote: '',
        }),
      ).toThrow(/another product/);
      const page = await settings.list('bot');
      expect(page.catalog.product).toBe('bot');
      expect(page.settings.map((row) => row.key)).toEqual([
        'AI_REASONING_EFFORT_ASSISTANT',
        'ASSISTANT_ENABLED',
      ]);
      expect(page.envOnly.map((item) => item.key)).toEqual(['AI_MODEL_EMBEDDING']);
      expect((await settings.list('pages')).settings.map((row) => row.key)).not.toContain(
        'ASSISTANT_ENABLED',
      );
      expect(settings.productOf('ASSISTANT_ENABLED')).toBe('bot');
      expect(settings.productOf('AI_MAX_STEPS')).toBe('pages');

      const was = config.get('assistant').ASSISTANT_ENABLED;
      await settings.set('ASSISTANT_ENABLED', was ? 'false' : 'true', null);
      expect(config.get('assistant').ASSISTANT_ENABLED).toBe(!was);
      // A change on the other group leaves this one's value in place.
      await settings.set('AI_MAX_STEPS', '29', null);
      expect(config.get('assistant').ASSISTANT_ENABLED).toBe(!was);
      await settings.set('AI_REASONING_EFFORT_ASSISTANT', 'high', null);
      expect(config.get('ai').AI_REASONING_EFFORT_ASSISTANT).toBe('high');
      expect(config.get('ai').AI_MAX_STEPS).toBe(29);
      await expect(settings.set('ASSISTANT_ENABLED', 'maybe', null)).rejects.toMatchObject({
        status: 400,
      });

      await settings.reset('ASSISTANT_ENABLED');
      expect(config.get('assistant').ASSISTANT_ENABLED).toBe(was);
      await settings.reset('AI_REASONING_EFFORT_ASSISTANT');
      await settings.reset('AI_MAX_STEPS');
    } finally {
      forget();
      await settings.load();
    }
    // Once no page lists it, a value left behind is skipped.
    await expect(settings.list('bot')).rejects.toMatchObject({ status: 404 });
  });
});
