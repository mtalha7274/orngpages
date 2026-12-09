import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { iconPngFromSvg, MAX_ICON_SVG } from './business.tools';
import { McpToolError } from './mcp-error';

const ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#151412"/></svg>';

describe('set_site_icon draws the AI’s SVG to a PNG (you, 2026-12-07)', () => {
  it('a 512px PNG that keeps its transparency', async () => {
    const png = await iconPngFromSvg(ICON);
    const meta = await sharp(png).metadata();
    expect([meta.format, meta.width, meta.height, meta.hasAlpha]).toEqual(['png', 512, 512, true]);
    // A corner, outside the circle, stays see-through.
    const { data } = await sharp(png)
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer({
        resolveWithObject: true,
      });
    expect(data[3]).toBe(0);
  });

  it.each([
    ['not an SVG', '<div>hi</div>'],
    ['a script', `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`],
    [
      'another file',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="file:///etc/passwd"/></svg>',
    ],
    [
      'a link out',
      '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://x.example/a.svg#i"/></svg>',
    ],
    ['an entity', '<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg></svg>'],
    ['embedded HTML', '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject/></svg>'],
    [
      'a style that loads',
      '<svg xmlns="http://www.w3.org/2000/svg"><rect style="fill:url(https://x.example/p)"/></svg>',
    ],
  ])('refuses %s', async (_, svg) => {
    await expect(iconPngFromSvg(svg)).rejects.toBeInstanceOf(McpToolError);
  });

  it('takes links inside the icon itself (gradients) and keeps the size limit in the schema', async () => {
    const gradient =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g"><stop offset="0" stop-color="#f60"/><stop offset="1" stop-color="#fc0"/></linearGradient></defs><rect width="64" height="64" rx="14" fill="url(#g)"/></svg>';
    await expect(iconPngFromSvg(gradient)).resolves.toBeInstanceOf(Buffer);
    expect(MAX_ICON_SVG).toBe(20_000);
  });
});
