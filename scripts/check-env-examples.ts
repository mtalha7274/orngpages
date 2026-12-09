/**
 * Fails CI when a variable used in the backend zod env schema or the frontend `env.ts` schema is missing
 * from the matching `.env.example` file(s), or vice versa (B0.4.3). Run with:
 *   node --experimental-strip-types scripts/check-env-examples.ts
 *
 * Keys are extracted with a regex rather than importing the schema modules: the backend schema uses TS
 * parameter properties (needs the full build, not just type-stripping — see backend/src/database/README.md)
 * and the frontend one touches `import.meta.env`, which doesn't exist outside Vite.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = import.meta.dirname + '/..';

const SCHEMA_KEY_PATTERN = /^\s+([A-Z][A-Z0-9_]{2,}):\s/gm;
const EXAMPLE_KEY_PATTERN = /^([A-Z][A-Z0-9_]*)=/gm;

function extractKeys(path: string, pattern: RegExp): Set<string> {
  const content = readFileSync(path, 'utf8');
  const keys = new Set<string>();
  for (const match of content.matchAll(pattern)) {
    keys.add(match[1]);
  }
  return keys;
}

function diff(
  expected: Set<string>,
  actual: Set<string>,
): { missingFromExample: string[]; unusedInExample: string[] } {
  return {
    missingFromExample: [...expected].filter((key) => !actual.has(key)).toSorted(),
    unusedInExample: [...actual].filter((key) => !expected.has(key)).toSorted(),
  };
}

let failed = false;

/**
 * `strictExampleFile` is checked both ways (every schema key must appear there or in a lenient file, and
 * every key there must be schema-relevant). `lenientExampleFiles` (e.g. the root `.env.example`, shared with
 * docker compose and the frontend) only satisfy the "does this schema key have a home" direction — they're
 * allowed to carry keys the backend schema itself doesn't know about.
 */
function report(
  label: string,
  expected: Set<string>,
  strictExampleFile: string,
  lenientExampleFiles: string[] = [],
): void {
  const strictActual = extractKeys(strictExampleFile, EXAMPLE_KEY_PATTERN);
  const lenientActual = new Set(
    lenientExampleFiles.flatMap((file) => [...extractKeys(file, EXAMPLE_KEY_PATTERN)]),
  );
  const allActual = new Set([...strictActual, ...lenientActual]);
  const allExampleFiles = [strictExampleFile, ...lenientExampleFiles];

  const { missingFromExample } = diff(expected, allActual);
  const { unusedInExample } = diff(expected, strictActual);

  if (missingFromExample.length > 0) {
    failed = true;
    console.error(
      `[${label}] used in code but missing from ${allExampleFiles.join(', ')}:\n  ${missingFromExample.join('\n  ')}`,
    );
  }
  if (unusedInExample.length > 0) {
    failed = true;
    console.error(
      `[${label}] in ${strictExampleFile} but not used in code:\n  ${unusedInExample.join('\n  ')}`,
    );
  }
  if (missingFromExample.length === 0 && unusedInExample.length === 0) {
    console.log(`[${label}] OK (${expected.size} keys)`);
  }
}

const backendKeys = extractKeys(join(ROOT, 'backend/src/config/env.schema.ts'), SCHEMA_KEY_PATTERN);
// OPEN-SOURCE-PLAN OS1.3.8: the hosted product's keys have their own schema and example, checked apart, so neither
// carries the other's.
const CLOUD_SCHEMA = join(ROOT, 'backend/src/cloud/config/cloud-env.ts');
if (existsSync(CLOUD_SCHEMA)) {
  // OS2.2.1: a core key the hosted product only makes stricter (`RESEND_API_KEY` required there) lives in the core's
  // example, not here.
  const hostedOnly = new Set(
    [...extractKeys(CLOUD_SCHEMA, SCHEMA_KEY_PATTERN)].filter((key) => !backendKeys.has(key)),
  );
  report('backend (hosted)', hostedOnly, join(ROOT, 'backend/.env.cloud.example'));
}
// DY4.1: the site-secrets master key has its own file (kept out of the env files the `apps` container gets).
report('backend', backendKeys, join(ROOT, 'backend/.env.example'), [
  join(ROOT, '.env.example'),
  join(ROOT, 'backend/.site-secrets.example'),
]);

// OPEN-SOURCE-PLAN OS2.1: a self-hosted install's defaults name every key of the core's backend example, set
// (`KEY=…`), left unset (`# KEY=`) or set by its compose file (`# KEY: set by docker-compose.yml`), and no others.
const SELF_HOSTED_DEFAULTS = join(ROOT, 'self-hosting/defaults.env');
if (existsSync(SELF_HOSTED_DEFAULTS)) {
  const named = extractKeys(
    SELF_HOSTED_DEFAULTS,
    /^(?:# )?([A-Z][A-Z0-9_]*)(?:=|: set by docker-compose\.yml)/gm,
  );
  const coreExample = extractKeys(join(ROOT, 'backend/.env.example'), EXAMPLE_KEY_PATTERN);
  const { missingFromExample, unusedInExample } = diff(coreExample, named);
  if (missingFromExample.length > 0 || unusedInExample.length > 0) {
    failed = true;
    console.error(
      `[self-hosted defaults] self-hosting/defaults.env out of step with backend/.env.example:` +
        missingFromExample.map((key) => `\n  missing: ${key}`).join('') +
        unusedInExample.map((key) => `\n  not in the example: ${key}`).join(''),
    );
  } else {
    console.log(`[self-hosted defaults] OK (${named.size} keys)`);
  }
}

// Synthesized by frontend/vite.config.ts from the root .env, not read from frontend/.env.example directly.
const SYNTHESIZED_FRONTEND_KEYS = new Set([
  'VITE_ROOT_DOMAIN',
  'VITE_SITES_PORT',
  'VITE_ASSISTANT_APP_URL',
]);
const frontendKeys = new Set(
  [...extractKeys(join(ROOT, 'frontend/src/lib/env.ts'), SCHEMA_KEY_PATTERN)].filter(
    (key) => !SYNTHESIZED_FRONTEND_KEYS.has(key),
  ),
);
report('frontend', frontendKeys, join(ROOT, 'frontend/.env.example'));
const CLOUD_FRONTEND_SCHEMA = join(ROOT, 'frontend/src/cloud/lib/env.ts');
if (existsSync(CLOUD_FRONTEND_SCHEMA)) {
  report(
    'frontend (hosted)',
    extractKeys(CLOUD_FRONTEND_SCHEMA, SCHEMA_KEY_PATTERN),
    join(ROOT, 'frontend/.env.cloud.example'),
  );
}

if (failed) {
  console.error('\nEnv example drift detected — see above.');
  process.exit(1);
}
console.log('\nNo env example drift.');
