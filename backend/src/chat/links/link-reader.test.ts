import { describe, expect, it } from 'vitest';
import {
  colorsFromUrl,
  extractLinks,
  extractPageInfo,
  fetchPublicPage,
  isPublicAddress,
} from './link-reader';

describe('isPublicAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.20.0.1',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    '::',
    'fe80::1',
    'fd00::1',
    '::ffff:127.0.0.1',
    'not-an-ip',
  ])('blocks %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(false);
  });

  it.each(['1.1.1.1', '104.21.32.1', '2606:4700::6810:84e5'])('allows %s', (ip) => {
    expect(isPublicAddress(ip)).toBe(true);
  });
});

describe('fetchPublicPage', () => {
  it.each([
    'http://127.0.0.1/',
    'http://localhost/',
    'http://169.254.169.254/latest/meta-data/',
    'http://[::1]/',
    'http://example.com:8080/',
    'http://user:pass@example.com/',
    'ftp://example.com/',
  ])('refuses %s without connecting', async (link) => {
    await expect(fetchPublicPage(link)).rejects.toMatchObject({
      code: expect.stringMatching(/BLOCKED_ADDRESS|INVALID_LINK/),
    });
  });
});

describe('extractLinks', () => {
  it('finds, trims and dedupes links, capped at 3', () => {
    expect(
      extractLinks(
        'Use this (https://colorhunt.co/palette/f9f5f6f8e8eefdcedff2bed1). Also https://a.com, https://a.com https://b.com https://c.com',
      ),
    ).toEqual([
      'https://colorhunt.co/palette/f9f5f6f8e8eefdcedff2bed1',
      'https://a.com',
      'https://b.com',
    ]);
  });
});

describe('colorsFromUrl', () => {
  it('reads colorhunt palettes', () => {
    expect(colorsFromUrl(new URL('https://colorhunt.co/palette/f9f5f6f8e8eefdcedff2bed1'))).toEqual(
      ['#f9f5f6', '#f8e8ee', '#fdcedf', '#f2bed1'],
    );
  });

  it('reads coolors palettes', () => {
    expect(colorsFromUrl(new URL('https://coolors.co/palette/264653-2a9d8f-e9c46a'))).toEqual([
      '#264653',
      '#2a9d8f',
      '#e9c46a',
    ]);
  });

  it('ignores hex-looking ids on ordinary pages', () => {
    expect(colorsFromUrl(new URL('https://example.com/posts/abcdef123456'))).toEqual([]);
  });
});

describe('extractPageInfo', () => {
  it('reads a page with a character number that isn’t one', () => {
    const info = extractPageInfo(
      '<title>Pools &#8211; &#99999999; &#1114112;</title><p>Caf&#233; &#128512;</p>',
    );
    expect(info.title).toBe('Pools – &#99999999; &#1114112;');
    expect(info.text).toContain('Café 😀');
  });

  it('pulls title, description, text and palette, skipping scripts and black/white', () => {
    const info = extractPageInfo(`<html><head><title>Old &amp; Gold</title>
      <meta content="Warm bakery" name="description"><meta name="theme-color" content="#f2bed1">
      <style>body{color:#123456;background:#fff}a{color:#123456}</style></head>
      <body><script>ignore("#abcdef")</script><h1>Fresh bread</h1><p>Daily.</p></body></html>`);
    expect(info.title).toBe('Old & Gold');
    expect(info.description).toBe('Warm bakery');
    expect(info.themeColor).toBe('#f2bed1');
    expect(info.text).toBe('Fresh bread Daily.');
    expect(info.pageColors[0]).toBe('#123456');
    expect(info.pageColors).not.toContain('#ffffff');
  });
});
