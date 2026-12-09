/**
 * CLONE-ORIGINAL-PLAN CO6.1: the other sites a cloned site's pages load from or send to (CN8.3: images, videos and
 * fonts stay on their original addresses; CN8.2: forms send to the original endpoint from the visitor's browser), for
 * its CSP. Read from attributes and CSS only (never from text), `https:` origins only, at most `MAX` each.
 */
export interface CloneOrigins {
  img: string[];
  font: string[];
  connect: string[];
  form: string[];
}

const MAX = 40;
const FONT_FILE = /\.(?:woff2?|ttf|otf|eot)(?:[?#]|$)/i;

function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && /^[a-z0-9.-]+$/i.test(parsed.hostname)
      ? parsed.origin
      : null;
  } catch {
    return null;
  }
}

const unescapeHtml = (text: string) =>
  text
    .replaceAll('&quot;', '"')
    .replaceAll('&#x27;', "'")
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');

export function cloneOrigins(pages: readonly string[], css: string): CloneOrigins {
  const img = new Set<string>();
  const font = new Set<string>();
  const connect = new Set<string>();
  const form = new Set<string>();
  const add = (set: Set<string>, url: string) => {
    const origin = originOf(url);
    if (origin && set.size < MAX) set.add(origin);
  };
  for (const page of pages) {
    for (const match of page.matchAll(/\s(?:src|poster)="(https:[^"]+)"/g))
      add(img, unescapeHtml(match[1]!));
    for (const match of page.matchAll(/\ssrcset="([^"]+)"/g)) {
      for (const candidate of unescapeHtml(match[1]!).split(','))
        add(img, candidate.trim().split(/\s+/)[0] ?? '');
    }
    for (const match of page.matchAll(/\saction="(https:[^"]+)"/g))
      add(form, unescapeHtml(match[1]!));
    for (const match of page.matchAll(/\sdata-oc-send="([^"]+)"/g)) {
      for (const url of unescapeHtml(match[1]!).matchAll(/"u":"(https:[^"]+)"/g))
        add(connect, url[1]!);
    }
    for (const match of page.matchAll(/\sstyle="([^"]*url\([^"]*)"/g)) {
      for (const url of unescapeHtml(match[1]!).matchAll(/url\(\s*['"]?(https:[^'")\s]+)/g))
        add(img, url[1]!);
    }
  }
  for (const match of css.matchAll(/url\(\s*['"]?(https:[^'")\s]+)/g)) {
    add(FONT_FILE.test(match[1]!) ? font : img, match[1]!);
  }
  return { img: [...img], font: [...font], connect: [...connect], form: [...form] };
}
