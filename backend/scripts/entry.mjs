// Starts one backend process from `dist`: `node scripts/entry.mjs api|worker|sites|apps`.
const ENTRIES = { api: 'main', worker: 'main-worker', sites: 'main-sites', apps: 'main-apps' };
const entry = ENTRIES[process.argv[2]];
if (!entry) {
  console.error(`Usage: node scripts/entry.mjs ${Object.keys(ENTRIES).join('|')}`);
  process.exit(1);
}
await import(new URL(`../dist/${entry}.js`, import.meta.url).href);
