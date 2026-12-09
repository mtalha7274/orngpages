const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
/** Bracketed internal references that occasionally leak from context into a reply, e.g. `[s3]` or a stray
 * `[cs_…]`-style id if a future change-set id scheme ever uses a prefix instead of a bare UUID. */
const BRACKETED_ID_RE = /\[[a-z0-9_-]*\d[a-z0-9_-]*\]/gi;
/** Markdown link syntax `[label](href)` — the capture group only matches an allowed scheme, so an href with
 * any other scheme (e.g. `javascript:`) falls through to the "not allowed" branch below. */
const MARKDOWN_LINK_RE = /\[([^\]]*)\]\((https?:|mailto:|tel:)?[^)]*\)/gi;
/** A tool call some models (Gemini) write out as text instead of making it: `call:edit_file{…<ctrl46>…}`.
 * Everything from there on is machine output, never meant for the owner. */
const LEAKED_TOOL_CALL_RE = /\bcall:[a-z_]+\{[\s\S]*$/i;
/** The same from other models: GLM and Qwen write `<tool_call>…<arg_key>path</arg_key><arg_value>…` (or just the
 * tail of it), others `<function=…>`, `<invoke …>` or `<|…|>` tokens. Machine output from the first marker on. */
const LEAKED_MARKUP_RE =
  /<\/?(?:tool_calls?|tool_call_begin|arg_key|arg_value|function(?:[=\s>])|invoke\b|parameter\b)[\s\S]*$|<\|[\s\S]*$/i;
/** Code never belongs in a reply to the owner (they edit by asking, not by reading code). */
const CODE_FENCE_RE = /```[\s\S]*?(?:```|$)/g;
const CONTROL_TOKEN_RE = /<ctrl\d+>/gi;

/**
 * B9.7.1: strips internal identifiers and non-`https:`/`mailto:`/`tel:` links from the assistant's visible
 * text — the owner should never see a UUID, and a link the AI writes should only ever point at the live site,
 * a phone number, or an email address. Applied once, to the final persisted/streamed text of a turn.
 */
export function sanitizeAssistantText(text: string): string {
  const result = text
    .replace(LEAKED_TOOL_CALL_RE, '')
    .replace(LEAKED_MARKUP_RE, '')
    .replaceAll(CODE_FENCE_RE, '')
    .replaceAll(CONTROL_TOKEN_RE, '')
    .replaceAll(UUID_RE, '')
    .replaceAll(BRACKETED_ID_RE, '')
    .replaceAll(MARKDOWN_LINK_RE, (match, label: string, protocol: string | undefined) =>
      protocol ? match : label,
    );

  return (
    result
      // No em dashes anywhere in the product's text: " — " reads as a comma.
      .replaceAll(/\s*\u2014\s*/g, ', ')
      .replaceAll(/[ \t]{2,}/g, ' ')
      .replaceAll(/\n{3,}/g, '\n\n')
      .trim()
  );
}

const STOP_MARKERS = [
  '<tool_call',
  '</tool_call',
  '<arg_key',
  '</arg_key',
  '<arg_value',
  '</arg_value',
  '<function',
  '<invoke',
  '<parameter',
  '<|',
];
const FENCE = '```';
/** Longest marker, so a delta that ends mid-marker is held back until the next one decides. */
const HOLD_BACK = Math.max(FENCE.length, ...STOP_MARKERS.map((marker) => marker.length)) - 1;

/**
 * The live version of `sanitizeAssistantText` for streamed text: code fences are dropped, and everything from a
 * leaked tool call on (see LEAKED_MARKUP_RE) is never shown. One guard per text part; `push` returns what may be
 * shown of each delta, `flush` what's left at the end.
 */
export function createTextGuard(): { push: (delta: string) => string; flush: () => string } {
  let pending = '';
  let inFence = false;
  let stopped = false;
  const push = (delta: string): string => {
    if (stopped) {
      return '';
    }
    pending += delta;
    let out = '';
    for (;;) {
      if (inFence) {
        const end = pending.indexOf(FENCE);
        if (end === -1) {
          pending = pending.slice(-(FENCE.length - 1));
          return out;
        }
        pending = pending.slice(end + FENCE.length);
        inFence = false;
        continue;
      }
      const lower = pending.toLowerCase();
      const stopAt = Math.min(
        ...STOP_MARKERS.map((marker) => lower.indexOf(marker)).filter((index) => index !== -1),
      );
      const fenceAt = pending.indexOf(FENCE);
      if (Number.isFinite(stopAt) && (fenceAt === -1 || stopAt < fenceAt)) {
        out += pending.slice(0, stopAt);
        pending = '';
        stopped = true;
        return out;
      }
      if (fenceAt !== -1) {
        out += pending.slice(0, fenceAt);
        pending = pending.slice(fenceAt + FENCE.length);
        inFence = true;
        continue;
      }
      // Keep a tail that could still turn into a marker; show the rest.
      const safe = Math.max(0, pending.length - HOLD_BACK);
      const tail = pending.slice(safe);
      const risky = /[<`]/.test(tail) ? safe + tail.search(/[<`]/) : pending.length;
      out += pending.slice(0, risky);
      pending = pending.slice(risky);
      return out;
    }
  };
  return {
    push,
    flush: () => {
      if (stopped || inFence) {
        return '';
      }
      const rest = pending;
      pending = '';
      return rest;
    },
  };
}
