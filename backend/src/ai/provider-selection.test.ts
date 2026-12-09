import { afterEach, describe, expect, it, vi } from 'vitest';
import { AI_TEST_ENV } from '../../test/fakes/ai-env';
import { AppConfigService } from '../config/app-config.service';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('environment provider selection', () => {
  it.each(['dev', undefined])(
    'runs the production models (GLM) on every lane with APP_ENV=%s',
    async (appEnv) => {
      vi.stubEnv('APP_ENV', appEnv);
      vi.resetModules();
      const { AI_PROVIDER } = await import('./providers/active.js');
      const { ModelRouter } = await import('./model-router.js');
      const development = (await import('./providers-dev/openrouter.js')).openrouter;
      const production = (await import('./providers/openrouter.js')).openrouter;
      const router = new ModelRouter(new AppConfigService(AI_TEST_ENV));

      expect(AI_PROVIDER).toBe(development);
      // Dev mirrors production exactly (2026-10-17): same catalog; the models come from the env.
      expect(development.catalog).toEqual(production.catalog);
      for (const purpose of ['chat', 'draft', 'build', 'utility', 'planner'] as const) {
        expect(router.route(purpose)).toBe('z-ai/glm-5.3');
      }
      expect(router.route('vision')).toBe('z-ai/glm-5.3-flash');
      expect(router.fallback('chat')).toBe('deepseek/deepseek-v4.1-flash');
      expect(router.fallback('build')).toBe('deepseek/deepseek-v3.2');
    },
  );

  it('keeps the production provider when APP_ENV=prod', async () => {
    vi.stubEnv('APP_ENV', 'prod');
    vi.stubEnv('NODE_ENV', 'development');
    vi.resetModules();
    const { AI_PROVIDER } = await import('./providers/active.js');
    const { ModelRouter } = await import('./model-router.js');
    const router = new ModelRouter(new AppConfigService(AI_TEST_ENV));

    expect(AI_PROVIDER).toBe((await import('./providers/openrouter.js')).openrouter);
    expect(router.route('build')).toBe('z-ai/glm-5.3');
    expect(router.route('vision')).toBe('z-ai/glm-5.3-flash');
  });

  it('retains explicit model and fallback overrides in development', async () => {
    vi.stubEnv('APP_ENV', 'dev');
    vi.resetModules();
    const { ModelRouter } = await import('./model-router.js');
    const router = new ModelRouter(
      new AppConfigService({
        ...AI_TEST_ENV,
        AI_MODEL_CHAT: 'custom/chat',
        AI_MODEL_BUILD: 'custom/build',
        AI_MODEL_UTILITY: 'custom/utility',
        AI_MODEL_PLANNER: 'custom/planner',
        AI_MODEL_VISION: 'custom/vision',
        AI_MODEL_CHAT_FALLBACK: 'custom/fallback',
        AI_MODEL_BUILD_FALLBACK: 'none',
      }),
    );

    expect(router.route('chat')).toBe('custom/chat');
    expect(router.route('draft')).toBe('custom/chat');
    expect(router.route('build')).toBe('custom/build');
    expect(router.route('utility')).toBe('custom/utility');
    expect(router.route('planner')).toBe('custom/planner');
    expect(router.route('vision')).toBe('custom/vision');
    expect(router.fallback('chat')).toBe('custom/fallback');
    expect(router.fallback('build')).toBe('');
  });

  it('refuses to start without an AI model in the env (no code defaults)', async () => {
    const { ModelRouter } = await import('./model-router.js');
    const { AI_MODEL_BUILD: _omitted, ...rest } = AI_TEST_ENV;
    expect(() => new ModelRouter(new AppConfigService(rest)).route('build')).toThrow(
      /AI_MODEL_BUILD/,
    );
  });
});
