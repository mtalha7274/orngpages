import { parseMcpScopes } from '@repo/shared/mcp';
import { describe, expect, it } from 'vitest';
import { AppConfigService } from '../config/app-config.service';
import { bearerChallenge } from './mcp-challenge';
import { mcpUrls } from './mcp-urls';

const urls = mcpUrls(
  new AppConfigService({
    ROOT_DOMAIN: 'example.test',
    APP_URL: 'https://app.example.test/',
    API_URL: 'https://app.example.test',
  }),
);

describe('MCP addresses and challenges (MCP-SERVER-PLAN 4.1, 4.3)', () => {
  it('puts the MCP endpoint and its metadata on the app origin, without a trailing slash', () => {
    expect(urls).toEqual({
      issuer: 'https://app.example.test',
      resource: 'https://app.example.test/mcp',
      resourceMetadata: 'https://app.example.test/.well-known/oauth-protected-resource/mcp',
    });
  });

  it('points a 401 at the protected resource metadata with the default scopes', () => {
    expect(bearerChallenge(urls)).toBe(
      'Bearer realm="OrngPages", resource_metadata="https://app.example.test/.well-known/oauth-protected-resource/mcp", scope="projects:read projects:write projects:publish"',
    );
  });

  it('names the error and the missing scope for step-up', () => {
    expect(bearerChallenge(urls, 'insufficient_scope', ['contacts:read'])).toContain(
      'scope="contacts:read", error="insufficient_scope"',
    );
  });

  it('keeps only known scopes, in our order, once each', () => {
    // `builder:chat` was removed (2026-12-07): an app that still asks for it gets the rest.
    expect(parseMcpScopes('contacts:read  projects:read builder:chat admin projects:read')).toEqual(
      ['projects:read', 'contacts:read'],
    );
    expect(parseMcpScopes(undefined)).toEqual([]);
  });
});
