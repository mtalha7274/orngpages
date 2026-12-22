import { EMBED_FRAME_ORIGINS } from '@repo/shared/app';
import { SUPABASE_REF_RE, supabaseOrigin } from '@repo/shared/backend';
import type { CloneOrigins } from './clone-origins';

/** A CSP source with a path only matches the exact URL unless it ends in `/`; the assets base is a folder. */
function asFolder(url: string): string {
  return url.endsWith('/') ? url : `${url}/`;
}

/** CO6.1: extra `https:` origins for one directive, each checked to be a bare origin. */
function extra(list: string[] | undefined): string {
  return (list ?? [])
    .filter((origin) => /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(origin))
    .map((origin) => ` ${origin}`)
    .join('');
}

/**
 * Strict per-site CSP built from the manifest (B10.3.6). Scripts are pinned by hash. Styles allow inline: the
 * sites use `style="…"` attributes, which a style hash can't cover, and listing a hash makes browsers ignore
 * `'unsafe-inline'` (found by the real-URL preview, PREVIEW-PLAN V1). The preview reuses this with its own
 * `frameAncestors` (the dashboard) and `'self'` for its agent script. Sites with store islands (DY3.2) add `'self'` for
 * the islands file; `connect-src` falls back to `default-src 'self'`, so islands can only call the site's own `/_api`.
 */
export function buildCsp(
  cspHashes: {
    scripts: string[];
    styles: string[];
    self?: boolean;
    frames?: string[];
    /** CLONE-ORIGINAL-PLAN CO6.1: a cloned site's original addresses (images, fonts, form endpoints). */
    origins?: CloneOrigins;
    /** OPEN-SOURCE-PLAN OS0.7: another server's OrngBot popup: its script, its calls and its logo come from there. */
    widget?: string[];
    /** EXTERNAL-BACKEND-PLAN EB3.4: the site's own Supabase project (its ref), when it has one. */
    supabase?: string;
  },
  assetsPublicBaseUrl: string,
  options: { frameAncestors?: string; scriptSelf?: boolean } = {},
): string {
  const origins = cspHashes.origins;
  const widget = extra(cspHashes.widget);
  // Only a real project address, never text from a file. Pages call it (also live updates over wss) and show its files.
  const supabase =
    cspHashes.supabase && SUPABASE_REF_RE.test(cspHashes.supabase)
      ? supabaseOrigin(cspHashes.supabase)
      : null;
  const backend = supabase ? ` ${supabase}` : '';
  const connect = `${extra(origins?.connect)}${widget}${
    supabase ? `${backend} ${supabase.replace(/^https:/, 'wss:')}` : ''
  }`;
  const directives = [
    `default-src 'self'`,
    `script-src ${options.scriptSelf || cspHashes.self ? `'self' ` : ''}${cspHashes.scripts.join(' ')} https://challenges.cloudflare.com${widget}`,
    `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,
    `font-src https://fonts.gstatic.com${extra(origins?.font)}`,
    // AI-KEYS-PLAN: `blob:` for a photo the visitor just picked, previewed before it's sent (URL.createObjectURL).
    `img-src 'self' data: blob: ${asFolder(assetsPublicBaseUrl)} https://images.pexels.com${extra(origins?.img)}${widget}${backend}`,
    ...(origins?.img.length || supabase
      ? [`media-src 'self'${extra(origins?.img)}${backend}`]
      : []),
    ...(connect ? [`connect-src 'self'${connect}`] : []),
    // BUILDER-ENHANCEMENTS EN8: the kit's embeds (maps, video, booking, Instagram); Turnstile's human check.
    // SECURITY-FIXES-PLAN SF8.5: a page with the OrngBot popup also frames the widget host (its human check).
    `frame-src ${EMBED_FRAME_ORIGINS.join(' ')} https://challenges.cloudflare.com${(cspHashes.frames ?? []).map((origin) => ` ${origin}`).join('')}`,
    `form-action 'self'${extra(origins?.form)}`,
    `frame-ancestors ${options.frameAncestors ?? `'none'`}`,
  ];
  return directives.join('; ');
}
