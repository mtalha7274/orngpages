import { describe, expect, it } from 'vitest';
import { AI_TEST_ENV } from '../../test/fakes/ai-env';
import { AppConfigService } from '../config/app-config.service';
import { ConfigValidationError } from '../config/env.schema';
import { ModelRouter } from './model-router';
import { withModelTier } from './model-tier';

/** AI-SETTINGS-PLAN AM2, AM1. */
describe('Capable, and admin values over the env', () => {
  const env: Record<string, string> = {
    ...AI_TEST_ENV,
    AI_MODEL_CHAT: 'z-ai/glm-5.3-flash',
    AI_MODEL_BUILD: 'z-ai/glm-5.3-flash',
  };

  it('runs chat, build and planner on the Capable model in a Capable turn, and nothing else', async () => {
    const router = new ModelRouter(new AppConfigService(env));
    expect(router.route('build')).toBe('z-ai/glm-5.3-flash');
    await withModelTier('capable', async () => {
      expect(router.route('chat')).toBe('z-ai/glm-5.3');
      expect(router.route('build')).toBe('z-ai/glm-5.3');
      expect(router.route('planner')).toBe('z-ai/glm-5.3');
      expect(router.fallback('build')).toBe('deepseek/deepseek-v4-pro');
      expect(router.route('utility')).toBe(env.AI_MODEL_UTILITY);
      expect(router.route('vision')).toBe(env.AI_MODEL_VISION);
    });
    expect(router.route('chat')).toBe('z-ai/glm-5.3-flash');
  });

  it("lays the admin's values over the env until they're cleared, and checks a value without keeping it", () => {
    const config = new AppConfigService(env);
    const router = new ModelRouter(config);
    config.setOverlay('ai', { AI_MODEL_BUILD: 'x-ai/grok-4.3', AI_MAX_STEPS: '30' });
    expect(router.route('build')).toBe('x-ai/grok-4.3');
    expect(config.get('ai').AI_MAX_STEPS).toBe(30);
    expect(config.envValue('AI_MODEL_BUILD')).toBe('z-ai/glm-5.3-flash');
    expect(() => config.check('ai', { AI_COMPACT_AT: '2' })).toThrow(ConfigValidationError);
    expect(config.get('ai').AI_COMPACT_AT).toBe(Number(env.AI_COMPACT_AT));
    config.setOverlay('ai', {});
    expect(router.route('build')).toBe('z-ai/glm-5.3-flash');
  });
});
