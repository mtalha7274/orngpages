import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Logger } from '@nestjs/common';
import { type CodeDiagnostic, SERVICE_ICONS, SOCIAL_NETWORKS } from '@repo/shared';
import { SUPABASE_MODULE } from '@repo/shared/backend';
import { iconDeclarations } from './icons';
import { type AppSchema, appTypesDeclaration } from '@repo/shared/app';
import { siteComponentsDir } from './vendor';

/** C3.2: a TypeScript check over a site's files. TypeScript 7 is the native compiler (no JS API), so each check
 * writes the files to a temp dir under a shared root that holds the React and site-kit types, and runs `tsc`. */

const TIMEOUT_MS = 20_000;
const MAX_DIAGNOSTICS = 20;
const logger = new Logger('SiteTypeCheck');

const TSCONFIG = {
  compilerOptions: {
    target: 'es2022',
    lib: ['es2022', 'dom'],
    module: 'esnext',
    moduleResolution: 'bundler',
    jsx: 'react-jsx',
    // Site code is written by owners and a model: catch real mistakes (unknown names, wrong props, typos),
    // not missing annotations.
    strict: false,
    noImplicitAny: false,
    skipLibCheck: true,
    noEmit: true,
    types: [],
    noUncheckedSideEffectImports: false,
    allowJs: false,
    isolatedModules: true,
    resolveJsonModule: true,
    // BQ3.3: `@/components/ui/button`, the alias every shadcn/ui project uses, is `src/`.
    paths: { '@/*': ['./src/*'] },
  },
  include: ['**/*.ts', '**/*.tsx'],
};

const GLOBALS = "declare module '*.css';\n";
/** Custom properties (`style={{ '--grid-min': '16rem' }}`) are fine in site code. */
const CSS_VARIABLES =
  "import 'react';\ndeclare module 'react' {\n  interface CSSProperties {\n    [key: `--${string}`]: string | number | undefined;\n  }\n}\n";

const union = (values: readonly string[]) =>
  values.map((value) => JSON.stringify(value)).join(' | ');

/** A declaration file's `@repo/shared` import, which only ever brings these two names to the kit's public types. */
const sharedTypes = (source: string) =>
  source.replace(
    /^import \{[^}]*\} from "@repo\/shared";$/m,
    `type ServiceIcon = ${union(SERVICE_ICONS)};\ntype SocialNetwork = ${union(SOCIAL_NETWORKS)};`,
  );

const RELATIVE_IMPORT_RE = /\bfrom "(\.\.?\/[^"]+)\.mjs"/g;

/**
 * The kit's declarations, by their path under `dist/` (`kit/index.d.mts`), with every chunk they import. BUILD-REVIEW
 * (2026-11-10): once `kit/render` imported `app-client` too, the bundler moved the hooks' types to a shared chunk
 * (`app-client-<hash>.d.mts`); copying `kit/index.d.mts` alone left that import unresolved, so every hook was `any`
 * and a generic list's item type came out `unknown`.
 */
async function kitDeclarations(): Promise<Map<string, string>> {
  const dist = join(siteComponentsDir(), 'dist');
  const files = new Map<string, string>();
  if (!existsSync(join(dist, 'kit/index.d.mts'))) {
    files.set('kit/index.d.mts', 'declare const kit: any;\nexport = kit;\n');
    return files;
  }
  const queue = ['kit/index.d.mts'];
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (files.has(path) || !existsSync(join(dist, path))) {
      continue;
    }
    // eslint-disable-next-line no-await-in-loop -- a handful of chunks, each found from the last
    const source = sharedTypes(await readFile(join(dist, path), 'utf8'));
    files.set(path, source);
    for (const [, relative] of source.matchAll(RELATIVE_IMPORT_RE)) {
      queue.push(join(dirname(path), `${relative}.d.mts`));
    }
  }
  return files;
}

function tscPath(): string | null {
  try {
    const typescript = dirname(require.resolve('typescript/package.json'));
    const platform = `@typescript/typescript-${process.platform}-${process.arch}/package.json`;
    const exe = join(
      dirname(require.resolve(platform, { paths: [typescript] })),
      'lib',
      process.platform === 'win32' ? 'tsc.exe' : 'tsc',
    );
    return existsSync(exe) ? exe : null;
  } catch {
    return null;
  }
}

/** A package's folder, resolved from `from` (some packages don't export their package.json). */
function packageDir(name: string, from: string): string {
  let dir = dirname(require.resolve(name, { paths: [from] }));
  while (!existsSync(join(dir, 'package.json')) || !dir.endsWith(name.split('/').at(-1)!)) {
    const parent = dirname(dir);
    if (parent === dir) {
      throw new Error(`Could not locate ${name}`);
    }
    dir = parent;
  }
  return dir;
}

let rootPromise: Promise<string> | null = null;

/** The shared root: `node_modules` with React types (linked) and `@orngpages/site-kit` (generated), made once. */
function typesRoot(): Promise<string> {
  rootPromise ??= (async () => {
    const root = await mkdtemp(join(tmpdir(), 'orngpages-typecheck-'));
    const modules = join(root, 'node_modules');
    await mkdir(join(modules, '@repo'), { recursive: true });
    await symlink(
      join(dirname(require.resolve('@repo/shared')), '..'),
      join(modules, '@repo/shared'),
      'dir',
    );
    const reactTypes = dirname(require.resolve('@types/react/package.json'));
    const csstype = dirname(require.resolve('csstype/package.json', { paths: [reactTypes] }));
    await mkdir(join(modules, '@types'), { recursive: true });
    await mkdir(join(modules, '@orngpages/site-kit'), { recursive: true });
    await symlink(reactTypes, join(modules, '@types/react'), 'dir');
    await symlink(csstype, join(modules, 'csstype'), 'dir');
    await writeFile(
      join(modules, '@orngpages/site-kit/package.json'),
      JSON.stringify({ name: '@orngpages/site-kit', types: 'kit/index.d.mts' }),
    );
    for (const [path, source] of await kitDeclarations()) {
      const target = join(modules, '@orngpages/site-kit', path);
      // eslint-disable-next-line no-await-in-loop -- a handful of files, written once per process
      await mkdir(dirname(target), { recursive: true });
      // eslint-disable-next-line no-await-in-loop -- a handful of files, written once per process
      await writeFile(target, source);
    }
    // BQ3.3: the kit re-exports `cn`, `cva` and `Slot`; their types come from these packages.
    const kitDir = siteComponentsDir();
    const cva = packageDir('class-variance-authority', kitDir);
    const links: [string, string][] = [
      ['cn', packageDir('cn', kitDir)],
      ['class-variance-authority', cva],
      ['clsx', packageDir('clsx', cva)],
      ['@radix-ui/react-slot', packageDir('@radix-ui/react-slot', kitDir)],
      // EXTERNAL-BACKEND-PLAN EB3.2: the client, typed with the project's own tables (`src/lib/database.types.ts`).
      [SUPABASE_MODULE, packageDir(SUPABASE_MODULE, kitDir)],
    ];
    await mkdir(join(modules, '@supabase'), { recursive: true });
    await mkdir(join(modules, '@radix-ui'), { recursive: true });
    await Promise.all(links.map(([name, dir]) => symlink(dir, join(modules, name), 'dir')));
    // BQ3.4: every lucide icon, so a misspelt one is "has no exported member".
    await mkdir(join(modules, 'lucide-react'), { recursive: true });
    await writeFile(
      join(modules, 'lucide-react/package.json'),
      JSON.stringify({ name: 'lucide-react', types: 'index.d.ts' }),
    );
    await writeFile(join(modules, 'lucide-react/index.d.ts'), iconDeclarations());
    return root;
  })();
  rootPromise.catch(() => {
    rootPromise = null;
  });
  return rootPromise;
}

const LINE_RE = /^(.+?)\((\d+),(\d+)\): error TS(\d+): (.*)$/;

/**
 * BUILD-REVIEW J2 (save what builds): the TypeScript errors that mean the site won't run, so they still refuse a
 * write. Everything else (a field the type lacks, a prop of the wrong type, an argument count) runs in the browser the
 * way Vite runs it, and goes to the finish pass instead. Syntax (1xxx) is always fatal.
 */
const FATAL_CODES = new Set([
  2300, // Duplicate identifier
  2304, // Cannot find name
  2305, // Module has no exported member
  2306, // File is not a module
  2307, // Cannot find module
  2349, // This expression is not callable
  2351, // This expression is not constructable
  2364, // Invalid left-hand side of assignment
  2392, // Multiple constructor implementations
  2393, // Duplicate function implementation
  2448, // Block-scoped variable used before its declaration
  2449, // Class used before its declaration
  2451, // Cannot redeclare block-scoped variable
  2552, // Cannot find name. Did you mean
  2580, // Cannot find name 'require'
  2588, // Cannot assign to a constant
  2604, // JSX element type has no construct or call signatures
  2613, // Module has no default export
  2614, // Module has no exported member (did you mean a default import)
  2630, // Cannot assign to a function
  2662, // Cannot find name. Did you mean the static member
  2663, // Cannot find name. Did you mean the instance member
  2693, // Only refers to a type, but is being used as a value
  2708, // Cannot use namespace as a value
  2724, // Has no exported member named. Did you mean
  2786, // Cannot be used as a JSX component
  18004, // No value exists in scope for the shorthand property
]);

/** `x.missing(...)`: calling a property the type doesn't have throws, and so does a missing member of a module. */
function fatalMissingProperty(
  message: string,
  source: string | undefined,
  line: number,
  column: number,
): boolean {
  const name = /^Property '(\w+)' does not exist on type '([^']*)'/.exec(message);
  if (!name) {
    return false;
  }
  if (name[2]!.startsWith('typeof ')) {
    return true;
  }
  const property = name[1]!;
  const text = source?.split('\n')[line - 1];
  if (!text || text.slice(column - 1, column - 1 + property.length) !== property) {
    return false;
  }
  return /^\s*\(/.test(text.slice(column - 1 + property.length));
}

/** Whether a type error means the site won't run (exported for tests). */
export function isFatalTypeError(
  code: number,
  message: string,
  source?: string,
  line = 0,
  column = 0,
): boolean {
  if (code < 2000 || FATAL_CODES.has(code)) {
    return true;
  }
  return (code === 2339 || code === 2551) && fatalMissingProperty(message, source, line, column);
}

export interface TypeCheck {
  /** Errors that mean the site won't run: they refuse a save. */
  errors: CodeDiagnostic[];
  /** Type mismatches that still run (J2): saved, then listed for the finish pass. */
  warnings: CodeDiagnostic[];
}

/** "No overload matches this call." alone says nothing: with the first reason under it (a table that isn't there). */
function overloadDetail(message: string, lines: readonly string[], index: number): string {
  if (message !== 'No overload matches this call.') return '';
  for (let next = index + 1; /^\s/.test(lines[next] ?? ''); next += 1) {
    const text = lines[next]!.trim();
    if (text !== '' && !/^(?:Overload |The last overload)/.test(text))
      return ` ${text}`.slice(0, 300);
  }
  return '';
}

function parseOutput(output: string, files: ReadonlyMap<string, string>): TypeCheck {
  const result: TypeCheck = { errors: [], warnings: [] };
  const lines = output.split('\n');
  for (const [index, line] of lines.entries()) {
    const match = LINE_RE.exec(line.trim());
    if (match && files.has(match[1]!)) {
      const diagnostic = {
        file: match[1]!,
        line: Number(match[2]),
        column: Number(match[3]),
        message: match[5]! + overloadDetail(match[5]!, lines, index),
      };
      const fatal = isFatalTypeError(
        Number(match[4]),
        diagnostic.message,
        files.get(diagnostic.file),
        diagnostic.line,
        diagnostic.column,
      );
      (fatal ? result.errors : result.warnings).push(diagnostic);
    }
  }
  // Every warning is kept: the schema follow-up (schema-follow.ts) renames or adds a field at each one.
  return {
    errors: result.errors.slice(0, MAX_DIAGNOSTICS),
    warnings: result.warnings.slice(0, 400),
  };
}

/** Type errors in the site's `.ts`/`.tsx` files, split into what stops the site running and what doesn't. If the
 * compiler isn't available or fails to run, the check is skipped (logged) rather than blocking every save. */
export async function typeCheckSite(
  files: ReadonlyMap<string, string>,
  appSchema: AppSchema | null = null,
): Promise<TypeCheck> {
  const tsc = tscPath();
  if (!tsc) {
    logger.warn('TypeScript compiler not found; skipping the type check');
    return { errors: [], warnings: [] };
  }
  const root = await typesRoot();
  const dir = await mkdtemp(join(root, 'site-'));
  try {
    await writeFile(join(dir, 'tsconfig.json'), JSON.stringify(TSCONFIG));
    await writeFile(join(dir, 'globals.d.ts'), GLOBALS);
    await writeFile(join(dir, 'css-variables.d.ts'), CSS_VARIABLES);
    // DY2.2: typed collections (`useQuery('products')` → products with their public fields only).
    if (appSchema) {
      await writeFile(join(dir, 'orngpages-app.d.ts'), appTypesDeclaration(appSchema));
    }
    await Promise.all(
      [...files]
        // JSON data files are written too, so `import data from './data.json'` type-checks.
        .filter(([path]) => /\.(?:tsx?|json)$/.test(path))
        .map(async ([path, content]) => {
          await mkdir(dirname(join(dir, path)), { recursive: true });
          await writeFile(join(dir, path), content);
        }),
    );
    const { code, output } = await new Promise<{ code: number | null; output: string }>(
      (resolve) => {
        execFile(
          tsc,
          ['-p', 'tsconfig.json', '--pretty', 'false'],
          { cwd: dir, timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 },
          (error, stdout, stderr) =>
            resolve({
              code: error ? ((error as { code?: number }).code ?? null) : 0,
              output: `${stdout}${stderr}`,
            }),
        );
      },
    );
    const diagnostics = parseOutput(output, files);
    if (code !== 0 && diagnostics.errors.length + diagnostics.warnings.length === 0) {
      logger.warn(`Type check did not run cleanly (exit ${code}): ${output.slice(0, 500)}`);
    }
    return diagnostics;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
