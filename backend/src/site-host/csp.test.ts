import { describe, expect, it } from 'vitest';
import { buildCsp } from './csp';

/** BUILDER-ENHANCEMENTS EN8: the kit's embeds, spelled out so a new frame host is a visible change here. */
const FRAMES =
  'https://www.google.com https://www.youtube-nocookie.com https://player.vimeo.com https://calendly.com https://cal.com https://app.cal.com https://*.cal.com https://www.instagram.com';

describe('buildCsp (B10.3.6)', () => {
  it('builds every required directive from the manifest hashes and assets base url', () => {
    const csp = buildCsp(
      { scripts: [`'sha256-abc'`], styles: [`'sha256-def'`] },
      'https://assets.example.com',
    );
    expect(csp).toContain(`default-src 'self'`);
    expect(csp).toContain(`script-src 'sha256-abc' https://challenges.cloudflare.com`);
    // Inline style attributes need 'unsafe-inline', which a listed hash would switch off.
    expect(csp).toContain(`style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`);
    expect(csp).toContain('font-src https://fonts.gstatic.com');
    expect(csp).toContain(
      `img-src 'self' data: blob: https://assets.example.com/ https://images.pexels.com`,
    );
    expect(csp).toContain(`frame-src ${FRAMES} https://challenges.cloudflare.com`);
    expect(csp).toContain(`form-action 'self'`);
    expect(csp).toContain(`frame-ancestors 'none'`);
  });

  it('lets the preview be framed by the dashboard and load its agent script', () => {
    const csp = buildCsp(
      { scripts: [`'sha256-abc'`], styles: [] },
      'http://localhost:9000/assets/',
      {
        frameAncestors: 'http://localhost:5180',
        scriptSelf: true,
      },
    );
    expect(csp).toContain(`script-src 'self' 'sha256-abc'`);
    expect(csp).toContain('frame-ancestors http://localhost:5180');
    expect(csp).toContain("img-src 'self' data: blob: http://localhost:9000/assets/ ");
  });

  it('lets a page with the bot frame the widget host, and nothing else changes (SECURITY-FIXES-PLAN SF8.5)', () => {
    const base = { scripts: [`'sha256-abc'`], styles: [], self: true };
    const without = buildCsp(base, 'https://assets.example.com');
    const withBot = buildCsp(
      { ...base, frames: ['https://widget.example.com'] },
      'https://assets.example.com',
    );
    expect(withBot).toBe(
      without.replace(
        `frame-src ${FRAMES} https://challenges.cloudflare.com`,
        `frame-src ${FRAMES} https://challenges.cloudflare.com https://widget.example.com`,
      ),
    );
  });

  it("lets another server's popup load, call and show its logo from there (OPEN-SOURCE-PLAN OS0.7)", () => {
    const csp = buildCsp(
      {
        scripts: [`'sha256-abc'`],
        styles: [],
        widget: ['https://widget.bot.test', 'https://api.bot.test', 'http://evil.test'],
      },
      'https://assets.example.com',
    );
    const widget = ' https://widget.bot.test https://api.bot.test';
    expect(csp).toContain(`script-src 'sha256-abc' https://challenges.cloudflare.com${widget};`);
    expect(csp).toContain(`https://images.pexels.com${widget};`);
    expect(csp).toContain(`connect-src 'self'${widget};`);
    expect(csp).not.toContain('evil.test');
  });

  it('lets the kit embeds frame their hosts and nothing else, with scripts unchanged (EN8)', () => {
    const csp = buildCsp({ scripts: [`'sha256-abc'`], styles: [] }, 'https://assets.example.com');
    const frames = /frame-src ([^;]*)/.exec(csp)![1]!.split(' ');
    // EN21: the one wildcard is Cal.com's organization hosts (cal.com redirects members there).
    const plain = frames.filter((origin) => origin !== 'https://*.cal.com');
    expect(frames.length - plain.length).toBe(1);
    expect(plain.every((origin) => /^https:\/\/[a-z0-9.-]+$/.test(origin))).toBe(true);
    expect(csp).toContain(`script-src 'sha256-abc' https://challenges.cloudflare.com;`);
    expect(csp).not.toMatch(/child-src|\*\.(?:youtube|vimeo|calendly|instagram)/);
  });
});
