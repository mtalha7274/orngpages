import { JwtService } from '@nestjs/jwt';
import { describe, expect, it } from 'vitest';
import { AppConfigService } from '../config/app-config.service';
import { TokenService } from './token.service';

const AUTH_ENV = {
  JWT_ACCESS_SECRET: 'current-secret-at-least-32-characters',
  JWT_ACCESS_TTL: '15m',
  REFRESH_TOKEN_TTL_DAYS: '30',
  COOKIE_SECURE: 'false',
};

function tokenServiceWith(env: Record<string, string>): TokenService {
  return new TokenService(new JwtService({}), new AppConfigService(env));
}

describe('TokenService access token verification (B14.1.4 secret rotation)', () => {
  it('verifies a token signed with the current secret', () => {
    const service = tokenServiceWith(AUTH_ENV);
    const token = service.signAccessToken({ sub: 'user-1', sid: 'session-1' });
    expect(service.verifyAccessToken(token)).toMatchObject({ sub: 'user-1', sid: 'session-1' });
  });

  it('falls back to JWT_ACCESS_SECRET_PREVIOUS for a token signed before a rotation', () => {
    const oldSecret = 'old-secret-at-least-32-characters-long';
    const oldService = tokenServiceWith({ ...AUTH_ENV, JWT_ACCESS_SECRET: oldSecret });
    const tokenFromBeforeRotation = oldService.signAccessToken({ sub: 'user-1', sid: 'session-1' });

    const rotatedService = tokenServiceWith({
      ...AUTH_ENV,
      JWT_ACCESS_SECRET_PREVIOUS: oldSecret,
    });
    expect(rotatedService.verifyAccessToken(tokenFromBeforeRotation)).toMatchObject({
      sub: 'user-1',
      sid: 'session-1',
    });
  });

  it('rejects a token signed with neither the current nor previous secret', () => {
    const otherService = tokenServiceWith({
      ...AUTH_ENV,
      JWT_ACCESS_SECRET: 'unrelated-secret-at-least-32-characters',
    });
    const token = otherService.signAccessToken({ sub: 'user-1', sid: 'session-1' });

    const rotatedService = tokenServiceWith({
      ...AUTH_ENV,
      JWT_ACCESS_SECRET_PREVIOUS: 'yet-another-secret-at-least-32-characters',
    });
    expect(() => rotatedService.verifyAccessToken(token)).toThrow('invalid signature');
  });

  it('rejects an unrelated token when no previous secret is configured', () => {
    const otherService = tokenServiceWith({
      ...AUTH_ENV,
      JWT_ACCESS_SECRET: 'unrelated-secret-at-least-32-characters',
    });
    const token = otherService.signAccessToken({ sub: 'user-1', sid: 'session-1' });

    const service = tokenServiceWith(AUTH_ENV);
    expect(() => service.verifyAccessToken(token)).toThrow('invalid signature');
  });
});
