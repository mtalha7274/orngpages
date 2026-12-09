/**
 * BUILDER-QUALITY-PLAN BQ5.1/BQ5.2/BQ5.5: copy and pictures that make a site look unfinished or made up. Em dashes
 * are fixed by autofix (`fixEmDashes`); the rest is named to the model after each write and in the end-of-build check,
 * so the fix pass removes it. Owner-only facts belong in the site settings, never in page copy.
 */

const RULES: readonly { pattern: RegExp; problem: string }[] = [
  { pattern: /\blorem ipsum\b/i, problem: 'placeholder text ("lorem ipsum")' },
  {
    pattern: /\bUntitled(?: project| site)?\b/,
    problem: '"Untitled" as a name: use the business name',
  },
  {
    pattern: /\b(?:proudly serving|serving) your area\b|\bin your area\b|\bwhat we do best\b/i,
    problem: 'generic filler ("your area", "what we do best"): say the real thing or leave it out',
  },
  {
    pattern:
      /\b(?:John|Jane) (?:Doe|Smith)\b|\b(?:Happy|Satisfied|Verified) Customer\b|\bCustomer Name\b|\bClient Name\b/i,
    problem:
      'a made-up reviewer: show reviews only when the owner gave real ones (leave the section out until then)',
  },
  {
    pattern: /\(555\)\s?\d{3}[-\s]\d{4}|\b555[-.\s]\d{3}[-.\s]\d{4}\b|\b555-\d{4}\b/,
    problem: 'a made-up phone number: use the saved one (site settings) or leave it out',
  },
  {
    pattern:
      /\b(?:Add your|Insert your|Enter your business|Your (?:business|company) name\b)|\[(?:Your|Business|Company|Phone|Address|Email)[^\]]*\]/,
    problem: 'an instruction to the owner left in the copy',
  },
  {
    pattern: /\b123 Main St(?:reet)?\b|\binfo@example\.com\b|\bhello@example\.com\b/i,
    problem: 'a made-up address or email: use the saved one (site settings) or leave it out',
  },
];

/** BQ5.2: picture spots left empty or filled with a placeholder service. */
const IMAGE_RULES: readonly { pattern: RegExp; problem: string }[] = [
  {
    pattern: /\bimage-missing\b/,
    problem: "an empty image spot: put a photo there (the owner's, or search_stock_photos)",
  },
  {
    pattern:
      /\bsrc=\{?["'](?:#?|\/?placeholder[^"']*|https?:\/\/(?:via\.placeholder\.com|placehold\.co|placehold\.it|picsum\.photos|placekitten\.com|dummyimage\.com|source\.unsplash\.com)[^"']*)["']/,
    problem: "a placeholder image: use the owner's photos or search_stock_photos",
  },
];

/** Files whose text visitors read (the shipped UI components hold no copy). */
function isCopyFile(path: string): boolean {
  return /^src\/.+\.tsx$/.test(path) && !path.startsWith('src/components/ui/');
}

/** Form hints (`placeholder="you@example.com"`) and comments are fine. */
function visibleText(source: string): string {
  return source
    .replaceAll(/\bplaceholder=(?:"[^"]*"|'[^']*'|\{[^}]*\})/g, '')
    .replaceAll(/\/\*[\s\S]*?\*\//g, '')
    .replaceAll(/(^|[^:])\/\/.*$/gm, '$1');
}

/** "src/sections/Reviews.tsx: a made-up reviewer…", once per file and problem. */
export function copyProblems(
  files: ReadonlyMap<string, string>,
  paths?: Iterable<string>,
): string[] {
  const problems: string[] = [];
  for (const path of paths ?? files.keys()) {
    const source = files.get(path);
    if (source === undefined || !isCopyFile(path)) {
      continue;
    }
    const text = visibleText(source);
    for (const [rule, against] of [
      ...RULES.map((item) => [item, text] as const),
      ...IMAGE_RULES.map((item) => [item, source] as const),
    ]) {
      const match = rule.pattern.exec(against);
      if (match) {
        problems.push(`${path}: ${rule.problem} ("${match[0]}")`);
      }
    }
  }
  return problems;
}

/** BQ5.5: em dashes in a site's copy become what a careful writer would use: an en dash between numbers ("9–5"),
 * otherwise a comma. Only the AI's writes are fixed (autofix), never the owner's. */
export function fixEmDashes(source: string, path: string): string {
  if (!isCopyFile(path) || !source.includes('—')) {
    return source;
  }
  return source
    .replaceAll(/(\d)\s*—\s*(\d)/g, '$1–$2')
    .replaceAll(/\s*—\s*/g, ', ')
    .replaceAll(/,\s*([,.!?])/g, '$1');
}
