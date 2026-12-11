import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { sanitizeImage, sanitizeVisitorFile } from './package-sanitize';

const png = () =>
  sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 200, g: 10, b: 10 } } })
    .png()
    .withMetadata({ exif: { IFD0: { Artist: 'secret-location' } } })
    .toBuffer();

describe('package images and files (S2)', () => {
  it('re-encodes a real image and drops its metadata', async () => {
    const input = await png();
    const out = await sanitizeImage(input, 'png');
    expect(out).not.toBeNull();
    expect((await sharp(out!).metadata()).format).toBe('png');
    expect(out!.includes(Buffer.from('secret-location'))).toBe(false);
  });

  it('a polyglot (an image with a script after it) comes out as the image alone', async () => {
    const script = Buffer.from('<script>alert(document.cookie)</script><html>');
    const out = await sanitizeImage(Buffer.concat([await png(), script]), 'png');
    expect(out).not.toBeNull();
    expect(out!.includes(Buffer.from('<script>'))).toBe(false);
  });

  it('refuses an SVG, whatever it is called, and a type that does not match the bytes', async () => {
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><script>alert(1)</script></svg>',
    );
    expect(await sanitizeImage(svg, 'png')).toBeNull();
    expect(await sanitizeImage(svg, 'webp')).toBeNull();
    expect(await sanitizeImage(await png(), 'jpeg')).toBeNull();
    expect(await sanitizeImage(Buffer.from('not an image'), 'png')).toBeNull();
  });

  it('visitor files: PDFs must look like one, text must be UTF-8 without NUL', async () => {
    expect(
      await sanitizeVisitorFile(Buffer.from('%PDF-1.7\n...'), 'application/pdf'),
    ).not.toBeNull();
    expect(await sanitizeVisitorFile(Buffer.from('<html>'), 'application/pdf')).toBeNull();
    expect(await sanitizeVisitorFile(Buffer.from('hello ☀'), 'text/plain')).not.toBeNull();
    expect(await sanitizeVisitorFile(Buffer.from([0x68, 0x00, 0x69]), 'text/plain')).toBeNull();
    expect(await sanitizeVisitorFile(Buffer.from([0xff, 0xfe, 0xfd]), 'text/plain')).toBeNull();
    expect(await sanitizeVisitorFile(await png(), 'image/svg+xml')).toBeNull();
    expect(await sanitizeVisitorFile(await png(), 'image/png')).not.toBeNull();
  });
});
