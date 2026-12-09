import type { CodeDiagnostic } from '@repo/shared';

/**
 * 2026-11-11 eval: GLM 5.3 Flash sometimes writes a screen as its import lines only (the rest of the file missing,
 * the summary "placeholder"). The build then fails far from the cause ("No matching export for import default"), and
 * the model chased that error three times. This names the cause on the file itself, so the model rewrites it whole
 * and the rest of the write can save while it's held.
 */

/** Screens, sections, components and the app shell: files that must render something. */
const RENDERED_RE = /^src\/(?:(?:pages|sections|components)\/.+|Layout|App)\.tsx$/;
const IMPORT_RE = /\bimport\s[^'"]*?['"][^'"]+['"];?/g;
const COMMENT_RE = /\/\*[\s\S]*?\*\/|\/\/[^\n]*/g;

/** Whether a file is nothing but imports and comments. */
export function isStubFile(content: string): boolean {
  if (!/\bimport\s/.test(content)) return false;
  return content.replace(COMMENT_RE, '').replace(IMPORT_RE, '').trim().length === 0;
}

/** The changed rendered files of a write that hold only their import lines. */
export function stubFileProblems(
  current: ReadonlyMap<string, string>,
  files: ReadonlyMap<string, string>,
): CodeDiagnostic[] {
  const problems: CodeDiagnostic[] = [];
  for (const [path, content] of files) {
    if (!RENDERED_RE.test(path) || current.get(path) === content || !isStubFile(content)) {
      continue;
    }
    problems.push({
      file: path,
      line: null,
      column: null,
      message:
        'has only its import lines: the component itself is missing. Write the whole file (imports, the component and its default export) with write_files.',
    });
  }
  return problems;
}
