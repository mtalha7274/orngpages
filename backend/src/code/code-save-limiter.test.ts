import { describe, expect, it } from 'vitest';
import {
  CodeSaveLimiter,
  OWNER_SAVES_PER_ACCOUNT_MINUTE,
  OWNER_SAVES_PER_MINUTE,
} from './code-save-limiter';

/** CODE-EXPORT-PLAN CE1.16: hand saves per project and across an account's projects. */
function fakeRedis(down = false) {
  const counts = new Map<string, number>();
  return {
    multi() {
      const ops: string[] = [];
      const chain = {
        incr: (key: string) => (ops.push(key), chain),
        expire: () => (ops.push(''), chain),
        exec: async () => {
          if (down) throw new Error('redis down');
          return ops.map((key) => {
            if (!key) return [null, 1];
            counts.set(key, (counts.get(key) ?? 0) + 1);
            return [null, counts.get(key)];
          });
        },
      };
      return chain;
    },
  };
}

describe('CodeSaveLimiter', () => {
  it('caps saves across all of an account projects', async () => {
    const limiter = new CodeSaveLimiter(fakeRedis() as never);
    const results = [];
    for (let i = 0; i < OWNER_SAVES_PER_ACCOUNT_MINUTE + 1; i += 1) {
      // Spread over projects, so no project is over its own limit.
      // eslint-disable-next-line no-await-in-loop
      results.push(await limiter.saveRefusal(`p${i % 3}`, 'u1'));
    }
    expect(results.slice(0, -1).every((result) => result === null)).toBe(true);
    expect(results.at(-1)).toBe('account');
    expect(await limiter.saveRefusal('p9', 'u2')).toBeNull();
  });

  it('names the project limit first, and fails open when Redis is down', async () => {
    const limiter = new CodeSaveLimiter(fakeRedis() as never);
    for (let i = 0; i < OWNER_SAVES_PER_MINUTE; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await limiter.saveRefusal('p1', 'u1');
    }
    expect(await limiter.saveRefusal('p1', 'u1')).toBe('project');
    expect(await new CodeSaveLimiter(fakeRedis(true) as never).saveRefusal('p1', 'u1')).toBeNull();
  });
});
