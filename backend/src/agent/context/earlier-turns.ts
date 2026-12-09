/**
 * CLEAN-APPS-PLAN CL4.3: how an earlier turn's tool calls go into a later turn's prompt. The model needs to know what
 * it did (which files, which records, what passed), not the details again: the files as they are now are in the site
 * state, and every call of the turn repeats the whole history. After a 24-call first build, its full tool exchange
 * added ~14k tokens to each of the 11 calls of "Add 5 users in the preview" (2026-10-17). Deterministic, so the
 * history stays a stable, cacheable prefix.
 */

/** Longest string kept from an earlier call's input (a path, a name, the head of a file). */
export const EARLIER_TEXT_MAX_CHARS = 160;
/** Longest string kept from an earlier call's result (its summary or error). */
export const EARLIER_RESULT_MAX_CHARS = 300;
/** Items kept from a list in an earlier call's input (files written, journeys, records). */
export const EARLIER_LIST_MAX_ITEMS = 3;
const MAX_DEPTH = 4;

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}… (${text.length} characters)` : text;
}

/** An earlier call's input: short facts kept, long texts cut to a head and long lists to their first items. */
export function earlierToolInput(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return cut(value, EARLIER_TEXT_MAX_CHARS);
  if (value === null || typeof value !== 'object') return value;
  if (depth >= MAX_DEPTH) return Array.isArray(value) ? `(${value.length} items)` : '(…)';
  if (Array.isArray(value)) {
    const kept = value
      .slice(0, EARLIER_LIST_MAX_ITEMS)
      .map((item) => earlierToolInput(item, depth + 1));
    return value.length > EARLIER_LIST_MAX_ITEMS
      ? [...kept, `(${value.length - EARLIER_LIST_MAX_ITEMS} more)`]
      : kept;
  }
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>).map(([key, inner]) => [
      key,
      earlierToolInput(inner, depth + 1),
    ]),
  );
}

/** An earlier call's result: what it said (ok, summary, counts, the error), not the lists and details under it. */
export function earlierToolOutput(value: unknown): unknown {
  if (typeof value === 'string') return cut(value, EARLIER_RESULT_MAX_CHARS);
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return earlierToolInput(value);
  }
  const kept: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    if (typeof inner === 'string') kept[key] = cut(inner, EARLIER_RESULT_MAX_CHARS);
    else if (inner === null || typeof inner !== 'object') kept[key] = inner;
    else if (key === 'error') {
      const { code, message } = inner as { code?: unknown; message?: unknown };
      kept.error = {
        code,
        message: typeof message === 'string' ? cut(message, EARLIER_RESULT_MAX_CHARS) : message,
      };
    } else if (Array.isArray(inner)) kept[key] = `(${inner.length} items)`;
  }
  return kept;
}
