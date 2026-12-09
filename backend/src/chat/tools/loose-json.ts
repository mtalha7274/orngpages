/**
 * Models sometimes send a list or object field as a JSON string, and a long one (a whole first build's files) can
 * carry one slip: a quote inside code left unescaped (`className=\"x">`), or a raw line break. JSON.parse then throws
 * the whole call away (dating test 2026-11-10: 16.8k tokens, $0.10). This reads such text forgivingly: strict JSON
 * first, then the same text with the slips repaired. Anything still unreadable reports where it broke.
 */

export type LooseJsonResult = { ok: true; value: unknown } | { ok: false; error: string };

const WS = new Set([' ', '\t', '\n', '\r']);

function skipSpace(text: string, from: number): number {
  let at = from;
  while (at < text.length && WS.has(text[at]!)) at += 1;
  return at;
}

/** Whether a quote whose next character is at `from` can end a JSON string (structure follows), or sits in text. */
function closesString(text: string, from: number): boolean {
  const at = skipSpace(text, from);
  const next = text[at];
  if (next === undefined || next === '}' || next === ']' || next === ':') return true;
  if (next !== ',') return false;
  // After a comma, JSON goes on with a value or a key: `"`, `{`, `[`, a number, true/false/null.
  const after = text[skipSpace(text, at + 1)];
  return after === undefined || /["{[\]}\-0-9tfn]/.test(after);
}

/** The text with unescaped inner quotes, raw control characters and stray backslashes in strings escaped. */
export function repairJsonText(text: string): string {
  let out = '';
  let inString = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (!inString) {
      if (ch === '"') inString = true;
      out += ch;
      continue;
    }
    if (ch === '\\') {
      const next = text[i + 1];
      if (next !== undefined && '"\\/bfnrtu'.includes(next)) {
        out += ch + next;
        i += 1;
      } else {
        out += '\\\\';
      }
      continue;
    }
    if (ch === '"') {
      if (closesString(text, i + 1)) {
        inString = false;
        out += ch;
      } else {
        out += '\\"';
      }
      continue;
    }
    const code = ch.charCodeAt(0);
    if (code < 0x20) {
      out +=
        ch === '\n'
          ? '\\n'
          : ch === '\r'
            ? '\\r'
            : ch === '\t'
              ? '\\t'
              : `\\u${code.toString(16).padStart(4, '0')}`;
      continue;
    }
    out += ch;
  }
  return out;
}

/** Strict JSON, then the repaired text; the error names where the strict read broke and the text there. */
export function parseLooseJson(text: string): LooseJsonResult {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch (error) {
    try {
      return { ok: true, value: JSON.parse(repairJsonText(text)) as unknown };
    } catch {
      const message = error instanceof Error ? error.message : 'not valid JSON';
      const at = Number(/position (\d+)/.exec(message)?.[1]);
      const near = Number.isFinite(at)
        ? ` near \`${text.slice(Math.max(0, at - 40), at + 20).replace(/\s+/g, ' ')}\``
        : '';
      return { ok: false, error: `${message.replace(/ \(line \d+ column \d+\)/, '')}${near}` };
    }
  }
}
