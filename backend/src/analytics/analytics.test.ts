import { classifySource } from '@repo/shared';
import { describe, expect, it } from 'vitest';
import { countedPath } from './collector.service';
import { MAX_VALUES, rowsFromCounters } from './flush.service';
import { field } from './keys';
import { dayIn, projectTimeZone } from './time-zone';
import { browserOf, crawlerOf, deviceOf, isCountedAgent } from './user-agent';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

describe('classifySource', () => {
  it.each([
    [{ referrerHost: 'www.google.co.uk' }, 'search', 'Google'],
    [{ referrerHost: 'chatgpt.com' }, 'search', 'ChatGPT'],
    [{ referrerHost: 'gemini.google.com' }, 'search', 'Gemini'],
    [{ referrerHost: 'l.instagram.com' }, 'social', 'Instagram'],
    [{ referrerHost: 't.co' }, 'social', 'X'],
    [{ referrerHost: 'blog.example.com' }, 'referral', 'blog.example.com'],
    [{}, 'direct', 'Direct'],
    [{ utmSource: 'gbp' }, 'search', 'Google Maps'],
    [{ utmSource: 'Spring-News', utmMedium: 'email' }, 'referral', 'spring-news'],
    [{ referrerHost: 'www.google.com', adClick: true }, 'ads', 'Google'],
    [{ utmSource: 'facebook', utmMedium: 'paidsocial' }, 'ads', 'Facebook'],
    [{ adClick: true }, 'ads', 'Ads'],
    [{ utmSource: 'spring-sale', referrerHost: 'l.facebook.com' }, 'social', 'Facebook'],
  ])('%j is %s / %s', (input, group, name) => {
    expect(classifySource(input)).toMatchObject({ group, name });
  });

  it('marks AI assistants', () => {
    expect(classifySource({ referrerHost: 'perplexity.ai' }).ai).toBe(true);
    expect(classifySource({ referrerHost: 'www.bing.com' }).ai).toBeUndefined();
  });
});

describe('user agents', () => {
  it('reads device and browser', () => {
    expect([deviceOf(IPHONE), browserOf(IPHONE)]).toEqual(['Mobile', 'Safari']);
    expect([deviceOf(CHROME), browserOf(CHROME)]).toEqual(['Desktop', 'Chrome']);
  });

  it('skips bots, headless browsers and our own robots', () => {
    expect(isCountedAgent(IPHONE)).toBe(true);
    expect(isCountedAgent('Mozilla/5.0 (compatible; Googlebot/2.1)')).toBe(false);
    expect(isCountedAgent(CHROME.replace('Chrome/', 'HeadlessChrome/'))).toBe(false);
    expect(isCountedAgent(undefined)).toBe(false);
  });

  it('names search and AI crawlers', () => {
    expect(crawlerOf('Mozilla/5.0 (compatible; Googlebot/2.1)')).toBe('Google');
    expect(crawlerOf('Mozilla/5.0; compatible; OAI-SearchBot/1.0')).toBe('ChatGPT');
    expect(crawlerOf('ClaudeBot/1.0')).toBe('Anthropic (training)');
    expect(crawlerOf(IPHONE)).toBeNull();
  });
});

describe('time zones', () => {
  it('uses the store, then the country, then UTC', () => {
    expect(projectTimeZone({ storeZone: 'Europe/London' })).toBe('Europe/London');
    expect(projectTimeZone({ country: 'PK' })).toBe('Asia/Karachi');
    // The settings default (New York) says nothing about a business abroad.
    expect(projectTimeZone({ storeZone: 'America/New_York', country: 'GB' })).toBe('Europe/London');
    expect(projectTimeZone({ storeZone: 'Not/AZone' })).toBe('UTC');
  });

  it('buckets by the local day', () => {
    const at = new Date('2026-10-24T22:30:00Z');
    expect(dayIn('UTC', at)).toBe('2026-10-24');
    expect(dayIn('Asia/Karachi', at)).toBe('2026-10-25');
  });
});

describe('countedPath', () => {
  it('keeps the path and app patterns, drops queries and junk', () => {
    expect(countedPath('/services/?x=1')).toBe('/services');
    expect(countedPath('/profile/:id')).toBe('/profile/:id');
    expect(countedPath('services')).toBeNull();
    expect(countedPath('/a b<script>')).toBeNull();
  });
});

describe('rowsFromCounters', () => {
  it('groups metrics into rows', () => {
    const rows = rowsFromCounters(
      {
        [field('all', 'total', '', 'p')]: '3',
        [field('all', 'total', '', 'v')]: '2',
        [field('all', 'source', 'Google', 'v')]: '2',
      },
      new Set(),
    );
    expect(rows.get('all\ttotal\t')).toMatchObject({ pageviews: 3, visits: 2 });
    expect(rows.get('all\tsource\tGoogle')).toMatchObject({ visits: 2 });
  });

  it('counts values past the cap as Other, but never a value already stored', () => {
    const existing = new Set(Array.from({ length: MAX_VALUES }, (_, n) => `all\tpage\t/p${n}`));
    const rows = rowsFromCounters(
      { [field('all', 'page', '/new', 'p')]: '1', [field('all', 'page', '/p3', 'p')]: '4' },
      existing,
    );
    expect(rows.get('all\tpage\tOther')).toMatchObject({ pageviews: 1 });
    expect(rows.get('all\tpage\t/p3')).toMatchObject({ pageviews: 4 });
  });
});
