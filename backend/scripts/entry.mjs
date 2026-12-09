// Starts one backend process from `dist`: `node scripts/entry.mjs api|worker|sites|apps`.
//
// OPEN-SOURCE-PLAN OS3.7.3: the hosted product's entry (`dist/cloud/main*.js`) where this build has it, else the
// core's (`dist/main*.js`, a self-hosted install), as `docker-entrypoint.sh` picks them. `ORNGPAGES_EDITION=
// self-hosted` runs the core even where the hosted code is built. The `apps` process is the core's in both.
import { existsSync } from 'node:fs';

const ENTRIES = { api: 'main', worker: 'main-worker', sites: 'main-sites', apps: 'main-apps' };
const entry = ENTRIES[process.argv[2]];
if (!entry) {
  console.error(`Usage: node scripts/entry.mjs ${Object.keys(ENTRIES).join('|')}`);
  process.exit(1);
}
const hosted = new URL(`../dist/cloud/${entry}.js`, import.meta.url);
const useHosted =
  entry !== 'main-apps' && process.env.ORNGPAGES_EDITION !== 'self-hosted' && existsSync(hosted);
await import(useHosted ? hosted.href : new URL(`../dist/${entry}.js`, import.meta.url).href);
