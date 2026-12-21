import { posix } from 'node:path';
import { functionOfPath, holdsSupabaseSecret, SUPABASE_FUNCTIONS_DIR } from '@repo/shared/backend';
import { looksLikeSecret } from '@repo/shared/mcp';
import { build, type Loader, transform } from 'esbuild';

/**
 * EXTERNAL-BACKEND-PLAN EB4.4: what a function's code may do, read before it's deployed. It must parse, import only its
 * own files, `_shared` and pinned packages, name the keys it reads, and hold none. What it does with full rights or a
 * key can't be proven from here: that's why the owner is asked the first time.
 */

/** Who may call it. `schedule`: our own timer, by a key only the timer and the function know. */
export const FUNCTION_ACCESSES = ['signed-in', 'public', 'webhook', 'schedule'] as const;
export type FunctionAccess = (typeof FUNCTION_ACCESSES)[number];

/** The key a scheduled call carries, and the header it's in. */
export const SCHEDULE_KEY = 'SCHEDULE_KEY';
export const SCHEDULE_HEADER = 'x-schedule-key';

export interface FunctionCheck {
  refusals: string[];
  /** The files to send, the entry first: only what the entry reaches. */
  files: { path: string; content: string }[];
  /** The owner's keys it reads, by name. */
  secrets: string[];
  /** It uses the client that skips the access rules. */
  fullRights: boolean;
}

const MAX_FUNCTION_BYTES = 400_000;
const PLATFORM_KEY_RE = /^(?:SUPABASE_|SB_|DENO_)/;
const FULL_RIGHTS_RE =
  /\bsupabaseAdmin\b|\bSUPABASE_(?:SERVICE_ROLE_KEY|SECRET_KEYS?)\b|\bSUPABASE_DB_URL\b/;
/** `npm:stripe@17`, `jsr:@std/encoding@1/base64`: a package with a version, so the same code runs tomorrow. */
const PINNED_RE = /^(?:npm|jsr):(?:@[\w.-]+\/)?[\w.-]+@[\w.^~-]+(?:\/[\w./-]+)?$/;

export const functionEntry = (name: string) => `${SUPABASE_FUNCTIONS_DIR}${name}/index.ts`;

export async function checkFunction(
  name: string,
  access: FunctionAccess,
  all: ReadonlyMap<string, string>,
): Promise<FunctionCheck> {
  const entry = functionEntry(name);
  const refusals: string[] = [];
  const refuse = (message: string) => {
    if (!refusals.includes(message)) refusals.push(message);
  };
  const none = { refusals, files: [], secrets: [], fullRights: false };
  if (!all.has(entry)) {
    refuse(`There is no ${entry}. Write the function there first.`);
    return none;
  }
  const reached: string[] = [];
  let bundled: string;
  try {
    const result = await build({
      entryPoints: [entry],
      bundle: true,
      write: false,
      format: 'esm',
      target: 'esnext',
      platform: 'neutral',
      logLevel: 'silent',
      legalComments: 'none',
      plugins: [
        {
          name: 'function-files',
          setup(setup) {
            setup.onResolve({ filter: /.*/ }, ({ path, importer, kind }) => {
              if (kind === 'entry-point') return { path, namespace: 'function' };
              if (path.startsWith('node:')) return { path, external: true };
              if (path.startsWith('npm:') || path.startsWith('jsr:')) {
                if (!PINNED_RE.test(path))
                  refuse(
                    `Give "${path}" a version, like npm:stripe@17, so the same code runs tomorrow.`,
                  );
                return { path, external: true };
              }
              if (!path.startsWith('.')) {
                refuse(
                  `"${path}" can't be imported in a function. Use npm:name@version, jsr:name@version, node:name, or a file of yours in ${SUPABASE_FUNCTIONS_DIR}${name}/ or _shared/.`,
                );
                return { path, external: true };
              }
              const target = posix.normalize(posix.join(posix.dirname(importer), path));
              const owner = functionOfPath(target);
              if (owner !== name && owner !== '_shared') {
                refuse(
                  `${importer} imports ${path}, which isn't in this function's folder or _shared/.`,
                );
                return { path, external: true };
              }
              if (!all.has(target)) {
                refuse(
                  `${importer} imports ${path}, but there is no such file. (Write the .ts ending.)`,
                );
                return { path, external: true };
              }
              return { path: target, namespace: 'function' };
            });
            setup.onLoad({ filter: /.*/, namespace: 'function' }, ({ path }) => {
              reached.push(path);
              return { contents: all.get(path)!, loader: loaderOf(path) };
            });
          },
        },
      ],
    });
    bundled = result.outputFiles[0]!.text;
  } catch (error) {
    refuse(`It doesn't parse: ${firstError(error)}`);
    return none;
  }
  const files = [...new Set(reached)].map((path) => ({ path, content: all.get(path)! }));
  if (files.reduce((sum, file) => sum + file.content.length, 0) > MAX_FUNCTION_BYTES)
    refuse('The function is too big. Use a package for large parts.');
  for (const file of files) {
    // eslint-disable-next-line no-await-in-loop -- a few small files
    if (await holdsKey(file.content))
      refuse(
        `${file.path} has a key written into it. Read it with Deno.env.get('NAME') and have the owner add it on the Secrets page.`,
      );
  }
  const secrets = envNames(bundled, refuse).filter((key) => !PLATFORM_KEY_RE.test(key));
  if (access === 'schedule' && !secrets.includes(SCHEDULE_KEY)) {
    refuse(
      `Anyone could call a scheduled function, so it checks who asks. Start it with: if (req.headers.get('${SCHEDULE_HEADER}') !== Deno.env.get('${SCHEDULE_KEY}')) return new Response(null, { status: 401 });`,
    );
  }
  const owners = secrets.filter((key) => key !== SCHEDULE_KEY);
  if (access === 'webhook' && owners.length === 0) {
    refuse(
      "A webhook proves who sent it: verify its signature with the service's signing key, read with Deno.env.get('…_WEBHOOK_SECRET').",
    );
  }
  return { refusals, files, secrets: owners, fullRights: FULL_RIGHTS_RE.test(bundled) };
}

function loaderOf(path: string): Loader {
  return path.endsWith('.ts') ? 'ts' : 'text';
}

/** `Deno.env.get("NAME")`; without the second part it's used some other way. */
const ENV_RE = /\bDeno\s*\.\s*env\b(\s*\.\s*(get|has)\s*\(\s*"([^"\\]+)"\s*\))?/g;

/** The environment names the code reads. A name it works out while running can't be checked, so that's refused. */
function envNames(bundled: string, refuse: (message: string) => void): string[] {
  const names = new Set<string>();
  const byName = "Read each key by its name: Deno.env.get('STRIPE_SECRET_KEY').";
  for (const [, call, method, name] of bundled.matchAll(ENV_RE)) {
    if (call && method === 'get') names.add(name!);
    else if (!call) refuse(byName);
  }
  // The whole of Deno handed on, or read by a text, would hide which key is read.
  if (/\bDeno\b(?!\s*\.)/.test(bundled)) refuse(byName);
  if (/\bprocess\s*\.\s*env\b|\bprocess\s*\[/.test(bundled))
    refuse("Read keys with Deno.env.get('NAME'), not process.env.");
  return [...names].toSorted();
}

/** A key among the code's texts. Comments are left out first; an address or a class name isn't one. */
async function holdsKey(source: string): Promise<boolean> {
  if (holdsSupabaseSecret(source)) return true;
  let code = source;
  try {
    ({ code } = await transform(source, { loader: 'ts', legalComments: 'none', charset: 'utf8' }));
  } catch {
    // The build above says what's wrong with it.
  }
  const texts = code.matchAll(/"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`]*)`/g);
  for (const [, double, single, template] of texts) {
    const value = double ?? single ?? template ?? '';
    if (value.length < 16 || /^(?:npm:|jsr:|node:|https?:\/\/|\.{1,2}\/)/.test(value)) continue;
    if (!/\s/.test(value) && looksLikeSecret(value)) return true;
  }
  return false;
}

function firstError(error: unknown): string {
  const errors = (
    error as { errors?: { text: string; location?: { file: string; line: number } }[] }
  ).errors;
  const first = errors?.[0];
  if (!first) return 'the code could not be read.';
  const where = first.location
    ? ` (${first.location.file.replace(/^function:/, '')}:${first.location.line})`
    : '';
  return `${first.text}${where}`;
}

// --- Schedules --------------------------------------------------------------------------------------------------------

const FIELD = String.raw`(?:\*|\d{1,2}(?:-\d{1,2})?(?:,\d{1,2}(?:-\d{1,2})?)*)(?:\/\d{1,2})?`;
const CRON_RE = new RegExp(`^${FIELD}(?: ${FIELD}){4}$`);

/** Five fields, UTC, at most every five minutes: a timer that runs each second spends the owner's quota. */
export function scheduleRefusal(cron: string): string | null {
  if (!CRON_RE.test(cron))
    return 'Write the times as five cron fields in UTC, like "0 18 * * *" for every day at 18:00.';
  const [minute] = cron.split(' ');
  const every = /^(?:\*|\d{1,2}-\d{1,2})(?:\/(\d{1,2}))?$/.exec(minute!);
  if (every && Number(every[1] ?? 1) < 5)
    return 'Every five minutes is the most often a function runs.';
  if (minute!.split(',').length > 12)
    return 'Every five minutes is the most often a function runs.';
  return null;
}
