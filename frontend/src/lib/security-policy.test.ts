import { describe, expect, it } from 'vitest';
// oxlint-disable-next-line import/default -- read as text
import headersScript from '../../scripts/write-headers.mjs?raw';
import caddyfile from '../../../self-hosting/Caddyfile?raw';

/** `pnpm dev` sends no security policy, so what it blocks breaks only once it's served for real. */
describe('the dashboard’s security policy', () => {
  it('lets private pictures show: fetched with the sign-in, they’re addresses in memory', () => {
    const dashboard = caddyfile.slice(caddyfile.indexOf('root * /srv/web/frontend'));
    expect(/img-src [^;]*/.exec(dashboard)?.[0]).toContain(' blob: ');
    expect(headersScript).toContain("'blob:'");
  });
});
