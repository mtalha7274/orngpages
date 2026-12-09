import { describe, expect, it } from 'vitest';
import { env, envError } from './env';

describe('env', () => {
  it('validates the test environment without errors', () => {
    expect(envError).toBeNull();
    expect(env.VITE_ROOT_DOMAIN).toBe('lvh.me');
    expect(env.VITE_API_BASE_URL).toBe('/api/v1');
  });
});
