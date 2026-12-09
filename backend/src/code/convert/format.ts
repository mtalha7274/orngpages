import { format } from 'prettier';

/** Formats generated or edited site code so owners and the AI read tidy files. Never throws: unparseable code is
 * returned as is (the build reports the real error). */
export async function formatCode(source: string, path: string): Promise<string> {
  const parser = path.endsWith('.css') ? 'css' : path.endsWith('.json') ? 'json' : 'typescript';
  try {
    return await format(source, {
      parser,
      singleQuote: true,
      printWidth: 100,
      trailingComma: 'all',
    });
  } catch {
    return source;
  }
}
