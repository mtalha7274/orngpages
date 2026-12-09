/** A new project's name until its first message names it. Never shown on the site (BUILDER-QUALITY-PLAN BQ5.4). */
export const DEFAULT_PROJECT_NAME = 'Untitled project';

const FILLER =
  /\b(?:new|simple|small|nice|modern|beautiful|basic|cool|good|great|professional)\b\s*/gi;
const KINDS = 'website|web site|site|landing page|app|application|store|shop|platform';

/** Words that end a name: "my bakery in Austin" is "Bakery". */
const STOP = /\s+(?:in|at|near|with|that|which|where|who|and|to|for|of|on|so|like)\b.*$/i;

function titleCase(text: string): string {
  return text
    .replace(STOP, '')
    .replace(FILLER, '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => `${word[0]!.toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

/**
 * BQ5.4: a name from the owner's message when the requirements call gives none, so "Untitled" never reaches the
 * site: a quoted name, "called/named X", what it's for ("a website for my bakery" → "Bakery"), or what it is ("a
 * dating app" → "Dating App"). Null when nothing fits.
 */
export function nameFromMessage(message: string): string | null {
  const quoted = /["“]([^"”\n]{2,40})["”]/.exec(message)?.[1];
  if (quoted && /[A-Za-z]/.test(quoted)) {
    return quoted.trim();
  }
  const called = /\b(?:called|named)\s+([A-Z0-9][\w&'.-]*(?:\s+[A-Z0-9&][\w&'.-]*){0,4})/.exec(
    message,
  )?.[1];
  if (called) {
    return called.trim();
  }
  const forWhat = new RegExp(
    `\\b(?:${KINDS})\\s+for\\s+(?:my|our|a|an|the)?\\s*([a-z][a-z'&-]*(?:\\s+[a-z][a-z'&-]*){0,2})\\b`,
    'i',
  ).exec(message)?.[1];
  if (forWhat && titleCase(forWhat)) {
    return titleCase(forWhat);
  }
  const what = new RegExp(
    `\\b(?:a|an|my|our)\\s+((?:[a-z][a-z'&-]*\\s+){0,2}[a-z][a-z'&-]*)\\s+(${KINDS})\\b`,
    'i',
  ).exec(message);
  if (what && titleCase(what[1]!)) {
    const kind = /^(?:app|application|store|shop|platform)$/i.test(what[2]!)
      ? ` ${titleCase(what[2]!)}`
      : '';
    return `${titleCase(what[1]!)}${kind}`;
  }
  return null;
}
