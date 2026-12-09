import { isbot } from 'isbot';

/**
 * ANALYTICS-SEO-PLAN AS2.2: what a visitor's browser says about itself, in the words the Devices card shows. Our own
 * parser (a few patterns) rather than `ua-parser-js` 2.x, which is AGPL.
 */
export function deviceOf(ua: string): 'Mobile' | 'Tablet' | 'Desktop' {
  if (/iPad|Tablet|PlayBook|Silk|Android(?!.*Mobile)/i.test(ua)) {
    return 'Tablet';
  }
  if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone|BlackBerry|Opera Mini/i.test(ua)) {
    return 'Mobile';
  }
  return 'Desktop';
}

const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, 'Edge'],
  [/\b(OPR|Opera)\//, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/\b(FBAN|FBAV|FB_IAB)\b/, 'Facebook app'],
  [/\bInstagram\b/, 'Instagram app'],
  [/\bFirefox\/|FxiOS\//, 'Firefox'],
  [/\bCriOS\/|\bChrome\//, 'Chrome'],
  [/\bVersion\/[\d.]+.*Safari\//, 'Safari'],
];

export function browserOf(ua: string): string {
  return BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? 'Other';
}

/** Our own robots (screenshots, browser checks, domain checks) and headless browsers. */
const OWN_ROBOTS =
  /orngpages|HeadlessChrome|Playwright|Puppeteer|PhantomJS|Lighthouse|Chrome-Lighthouse/i;

/** Whether a request is a person's browser worth counting. */
export function isCountedAgent(ua: string | undefined): ua is string {
  return Boolean(ua) && ua!.length < 1000 && !isbot(ua) && !OWN_ROBOTS.test(ua!);
}

/**
 * AS2.10: search engine and AI crawlers, by the name the SEO page shows. Training and answering bots both count:
 * "Google and AI assistants read your site".
 */
const CRAWLERS: [RegExp, string][] = [
  [/Googlebot|Google-InspectionTool|GoogleOther/i, 'Google'],
  [/bingbot|BingPreview/i, 'Bing'],
  [/OAI-SearchBot|ChatGPT-User/i, 'ChatGPT'],
  [/GPTBot/i, 'OpenAI (training)'],
  [/Claude-SearchBot|Claude-User/i, 'Claude'],
  [/ClaudeBot|anthropic-ai/i, 'Anthropic (training)'],
  [/PerplexityBot|Perplexity-User/i, 'Perplexity'],
  [/Applebot/i, 'Apple'],
  [/DuckDuckBot|DuckAssistBot/i, 'DuckDuckGo'],
  [/YandexBot/i, 'Yandex'],
  [/meta-externalagent|meta-externalfetcher|facebookexternalhit/i, 'Meta'],
  [/CCBot/i, 'Common Crawl'],
];

export function crawlerOf(ua: string | undefined): string | null {
  if (!ua) {
    return null;
  }
  return CRAWLERS.find(([pattern]) => pattern.test(ua))?.[1] ?? null;
}
