import { type GoogleFont, GoogleFontSchema } from '@repo/shared';
import { Inject, Injectable, Logger, Module } from '@nestjs/common';
import type Redis from 'ioredis';
import { fetchPublicText } from '../chat/links/link-reader';
import { REDIS_CLIENT } from '../redis/redis.module';

/**
 * CLONE-IMPORT-PLAN CN5.2: is a font family on Google Fonts, and in which weights? A clone or an import asks before it
 * puts a family outside `FONT_IDS` on the theme (`googleFonts`); sites then load it from Google Fonts like the listed
 * ones (their CSP already allows fonts.googleapis.com and fonts.gstatic.com), so nothing is copied or stored.
 *
 * Only fonts.googleapis.com is asked, through the SSRF-guarded `fetchPublicText`; an answer from any other host is
 * ignored. Answers are kept in Redis (a month for a family, a day for "not there"), so each family is asked once.
 *
 * Licences: Google Fonts' catalogue is open-licensed (SIL OFL or Apache 2.0, plus the Ubuntu Font Licence for the
 * Ubuntu families). Its metadata API needs a key, so the licence isn't checked per family; `GOOGLE_FONT_DENYLIST`
 * holds the families we don't use (the UFL ones), and is where any other goes.
 */

export const GOOGLE_FONTS_HOST = 'fonts.googleapis.com';

/** Families never set from Google, lower case: the Ubuntu Font Licence ones (not OFL or Apache). */
export const GOOGLE_FONT_DENYLIST: ReadonlySet<string> = new Set([
  'ubuntu',
  'ubuntu condensed',
  'ubuntu mono',
  'ubuntu sans',
  'ubuntu sans mono',
]);

/** The weights asked for, one request each (asking several at once fails when any one is missing). */
const CHECK_WEIGHTS = [300, 400, 500, 600, 700, 800, 900] as const;
/** The whole check gives up after this, and the caller uses the closest listed font. */
const LOOKUP_TIMEOUT_MS = 8_000;
const FOUND_TTL_S = 30 * 24 * 60 * 60;
const MISSING_TTL_S = 24 * 60 * 60;
const cacheKey = (family: string) => `google-font:v1:${family.toLowerCase()}`;

/** Returns a stylesheet's text, or null when Google answers with an error or isn't reachable. */
export type FetchCss = (url: string) => Promise<string | null>;

/** A family name as written in CSS (`"roboto slab"`), tidied: null when it can't be a Google family. */
export function cleanFamily(name: string): string | null {
  const family = name
    .trim()
    .replace(/^["']|["']$/g, '')
    .replaceAll('+', ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return GoogleFontSchema.shape.family.safeParse(family).success ? family : null;
}

/** Google's spelling is usually each word capitalised (`Roboto Slab`, `Kaushan Script`); `DM Sans` keeps its own. */
function titleCase(family: string): string {
  return family.replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

export function googleCssUrl(family: string, weight: number): string {
  return `https://${GOOGLE_FONTS_HOST}/css2?family=${family.replaceAll(' ', '+')}:wght@${weight}&display=swap`;
}

/** A css2 answer serves the family when it has an `@font-face` for it. */
function servesFamily(css: string | null, family: string): boolean {
  if (!css || !css.includes('@font-face')) return false;
  const name = family.toLowerCase();
  return [...css.matchAll(/font-family:\s*['"]?([^;'"]+)['"]?\s*;/gi)].some(
    (match) => match[1]!.trim().toLowerCase() === name,
  );
}

/**
 * The family and the weights Google serves for it, or null (not on Google, denied, or Google unreachable). Pure:
 * `fetchCss` does the network, so tests pass a stand-in.
 */
export async function lookupGoogleFont(
  name: string,
  fetchCss: FetchCss,
): Promise<GoogleFont | null> {
  const family = cleanFamily(name);
  if (!family || GOOGLE_FONT_DENYLIST.has(family.toLowerCase())) return null;
  const spellings = [...new Set([family, titleCase(family)])];
  for (const spelling of spellings) {
    // eslint-disable-next-line no-await-in-loop -- the second spelling only when the first isn't there
    const answers = await Promise.all(
      CHECK_WEIGHTS.map(async (weight) => ({
        weight,
        ok: servesFamily(
          await fetchCss(googleCssUrl(spelling, weight)).catch(() => null),
          spelling,
        ),
      })),
    );
    const weights = answers.filter((answer) => answer.ok).map((answer) => answer.weight);
    if (weights.length > 0) return { family: spelling, weights };
  }
  return null;
}

/** Looks a family up once per family name (lower case), then reuses the answer. */
export type GoogleFontFinder = (family: string) => Promise<GoogleFont | null>;

@Injectable()
export class GoogleFontsService {
  private readonly logger = new Logger(GoogleFontsService.name);
  private readonly memory = new Map<string, GoogleFont | null>();

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /** `find` bound to this service, for code that takes a `GoogleFontFinder`. */
  readonly finder: GoogleFontFinder = (family) => this.find(family);

  async find(name: string): Promise<GoogleFont | null> {
    const family = cleanFamily(name);
    if (!family) return null;
    const key = cacheKey(family);
    if (this.memory.has(key)) return this.memory.get(key) ?? null;
    const stored = await this.redis.get(key).catch(() => null);
    if (stored !== null) {
      const parsed = stored === 'none' ? null : GoogleFontSchema.safeParse(JSON.parse(stored));
      const font = parsed?.success ? parsed.data : null;
      this.memory.set(key, font);
      return font;
    }
    const started = Date.now();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), LOOKUP_TIMEOUT_MS);
    });
    const result = await Promise.race([lookupGoogleFont(family, fetchGoogleCss), timeout]).finally(
      () => clearTimeout(timer),
    );
    if (result === 'timeout') {
      // Not cached: Google was slow, which says nothing about the family.
      this.logger.warn(`google_fonts.timeout family=${family}`);
      return null;
    }
    this.memory.set(key, result);
    await this.redis
      .set(
        key,
        result ? JSON.stringify(result) : 'none',
        'EX',
        result ? FOUND_TTL_S : MISSING_TTL_S,
      )
      .catch(() => undefined);
    this.logger.log(
      `google_fonts.lookup family=${family} found=${result ? result.weights.join(';') : 'no'} ms=${Date.now() - started}`,
    );
    return result;
  }
}

/** One css2 request through the SSRF-guarded fetch; only an answer from fonts.googleapis.com counts. */
async function fetchGoogleCss(url: string): Promise<string | null> {
  if (new URL(url).hostname !== GOOGLE_FONTS_HOST) return null;
  try {
    const result = await fetchPublicText(url, { maxBytes: 256 * 1024 });
    return new URL(result.finalUrl).hostname === GOOGLE_FONTS_HOST ? result.body : null;
  } catch {
    return null;
  }
}

@Module({ providers: [GoogleFontsService], exports: [GoogleFontsService] })
export class GoogleFontsModule {}
