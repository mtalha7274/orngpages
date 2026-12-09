import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AI_TEST_ENV } from '../../test/fakes/ai-env';
import {
  assertEnvGroups,
  ConfigValidationError,
  extendEnvGroup,
  parseEnvGroup,
} from './env.schema';

const core = {
  ROOT_DOMAIN: 'lvh.me',
  APP_URL: 'http://localhost:5173',
  API_URL: 'http://localhost:3000',
};

describe('parseEnvGroup', () => {
  it('applies defaults and coerces numbers', () => {
    expect(parseEnvGroup({ ...core, API_PORT: '4000' }, 'core')).toMatchObject({
      API_PORT: 4000,
      SITES_PORT: 3001,
      NODE_ENV: 'development',
    });
  });

  it('treats empty strings from .env files as missing', () => {
    expect(parseEnvGroup({ SENTRY_DSN: '' }, 'observability')).toEqual({});
  });

  it('reads an empty SITES_IPV6 as none (OPEN-SOURCE-PLAN OS2.1: the self-hosted compose file always passes it)', () => {
    const hosting = {
      SITES_CNAME_TARGET: 'sites.example.com',
      SITES_IPV4: '203.0.113.7',
      TLS_ASK_SECRET: 'x'.repeat(16),
    };
    expect(parseEnvGroup({ ...hosting, SITES_IPV6: '' }, 'hosting').SITES_IPV6).toBeUndefined();
    expect(parseEnvGroup({ ...hosting, SITES_IPV6: '2001:db8::7' }, 'hosting').SITES_IPV6).toBe(
      '2001:db8::7',
    );
  });

  it('takes every AI setting from the env, with no code defaults (2026-11-10)', () => {
    const ai = parseEnvGroup({ AI_API_KEY: 'key', ...AI_TEST_ENV }, 'ai');
    expect(ai.AI_MODEL_BUILD).toBe('z-ai/glm-5.3');
    expect(ai.AI_REASONING_EFFORT_UTILITY).toBe('none');
    expect(ai.AI_CONTEXT_WINDOW_OVERRIDE).toBeUndefined();
    expect(() =>
      parseEnvGroup({ AI_API_KEY: 'key', ...AI_TEST_ENV, AI_MODEL_CHAT: '' }, 'ai'),
    ).toThrow(/AI_MODEL_CHAT/);
    expect(() => parseEnvGroup({ ...AI_TEST_ENV, AI_MAX_STEPS: undefined }, 'ai')).toThrow(
      /AI_MAX_STEPS/,
    );
  });
});

describe('assertEnvGroups', () => {
  it('reports problems from every failing group at once', () => {
    let caught: unknown;
    try {
      assertEnvGroups({ APP_URL: 'not-a-url' }, ['core', 'db']);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConfigValidationError);
    const { problems } = caught as ConfigValidationError;
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('[core]');
    expect(problems[0]).toContain('ROOT_DOMAIN');
    expect(problems[1]).toContain('DATABASE_URL');
  });
});

describe('SINGLE_OWNER (OPEN-SOURCE-PLAN OS1.2)', () => {
  it('needs billing off', () => {
    expect(() =>
      parseEnvGroup({ SINGLE_OWNER: 'true', BILLING_ENABLED: 'true' }, 'billing'),
    ).toThrow(/SINGLE_OWNER=true needs BILLING_ENABLED=false/);
    expect(
      parseEnvGroup(
        { SINGLE_OWNER: 'true', BILLING_ENABLED: 'false', CREDITS_ENFORCED: 'false' },
        'billing',
      ).BILLING_ENABLED,
    ).toBe(false);
  });
});

describe('extendEnvGroup (OPEN-SOURCE-PLAN OS1.3.8)', () => {
  it("adds an edition's keys and checks to a core group", () => {
    extendEnvGroup('stock', { EXTRA_STOCK_KEY: z.string().default('a') }, [
      (stock) => (stock.EXTRA_STOCK_KEY === 'bad' ? 'EXTRA_STOCK_KEY is bad' : null),
    ]);
    const stock = parseEnvGroup({ PEXELS_API_KEY: 'key' }, 'stock') as Record<string, unknown>;
    expect(stock).toMatchObject({ PEXELS_API_KEY: 'key', EXTRA_STOCK_KEY: 'a' });
    expect(() => parseEnvGroup({ PEXELS_API_KEY: 'key', EXTRA_STOCK_KEY: 'bad' }, 'stock')).toThrow(
      /EXTRA_STOCK_KEY is bad/,
    );
    // The core's own problems and the extension's are reported together.
    expect(() => parseEnvGroup({ PEXELS_API_KEY: 5, EXTRA_STOCK_KEY: 3 }, 'stock')).toThrow(
      /PEXELS_API_KEY[\s\S]*EXTRA_STOCK_KEY/,
    );
  });
});
