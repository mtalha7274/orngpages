import { describe, expect, it } from 'vitest';
import { cloneOrigins } from './clone-origins';
import { buildCsp } from './csp';

/** CLONE-ORIGINAL-PLAN CO6.1: a cloned site's CSP lets in only the original addresses its pages use. */
describe('cloneOrigins', () => {
  it('reads images, fonts, form endpoints and plain form actions from attributes and CSS', () => {
    const page =
      '<img src="https://cdn.source.test/a.jpg" srcset="https://img.source.test/a-2x.jpg 2x, /local.jpg 1x">' +
      '<div style="background:url(&quot;https://bg.source.test/b.jpg&quot;)">https://text.only.test/x</div>' +
      '<form action="https://forms.source.test/post"></form>' +
      '<form data-oc-send="[{&quot;m&quot;:&quot;POST&quot;,&quot;u&quot;:&quot;https://api.source.test/apply&quot;}]"></form>' +
      '<img src="http://insecure.test/x.jpg">';
    const css =
      '@font-face{src:url("https://fonts.source.test/f.woff2")}.h{background:url(https://bg2.source.test/c.png)}';
    expect(cloneOrigins([page], css)).toEqual({
      img: [
        'https://cdn.source.test',
        'https://img.source.test',
        'https://bg.source.test',
        'https://bg2.source.test',
      ],
      font: ['https://fonts.source.test'],
      connect: ['https://api.source.test'],
      form: ['https://forms.source.test'],
    });
  });

  it('adds them to the CSP, and nothing for a site without them', () => {
    const csp = buildCsp(
      {
        scripts: [],
        styles: [],
        origins: {
          img: ['https://cdn.source.test', 'https://bad.test; script-src *'],
          font: ['https://fonts.source.test'],
          connect: ['https://api.source.test'],
          form: ['https://forms.source.test'],
        },
      },
      'https://assets.test',
    );
    expect(csp).toContain('https://images.pexels.com https://cdn.source.test;');
    expect(csp).toContain(`media-src 'self' https://cdn.source.test`);
    expect(csp).toContain('font-src https://fonts.gstatic.com https://fonts.source.test');
    expect(csp).toContain(`connect-src 'self' https://api.source.test`);
    expect(csp).toContain(`form-action 'self' https://forms.source.test`);
    expect(csp).not.toContain('bad.test');
    const plain = buildCsp({ scripts: [], styles: [] }, 'https://assets.test');
    expect(plain).not.toContain('connect-src');
    expect(plain).toContain(`form-action 'self';`);
  });
});
