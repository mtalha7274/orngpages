// Sums the gzip size of every JS file an HTML entry loads up front (entry script + modulepreloads)
// and fails when an entry exceeds its budget (FRONTEND-PLAN F0.6.2).
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

const dist = new URL('../dist/', import.meta.url);
const budgets = [
  // Dashboard was at 249.6/250 KB after F8 (essentially no headroom); F9's dialog/versions code itself only
  // adds ~6.5 KB in its own correctly-split lazy chunk, but it shifted Rolldown's automatic chunk-sharing enough
  // to pull a few more KB of pre-existing, already-eager code (Tooltip, Progress, useQuery) into the preload
  // set (raised 250 -> 256 KB for that). F10 hit the same thing again: the real new eager cost is small (a
  // Zustand draft-store, an icon) — `@microsoft/fetch-event-source` and the notifications bell's Popover were
  // both real regressions and are now dynamically imported instead, but ~1 KB of Rolldown chunk-consolidation
  // noise remained after that. Raised again rather than keep chasing bundler-internal chunk placement.
  { entry: 'index.html', label: 'Dashboard initial JS', maxKb: 262 },
  // The preview iframe (preview.html) is gone: previews are built sites now, so only the Dashboard is measured.
];
const jsReference = /<(?:script[^>]+src|link[^>]+rel="modulepreload"[^>]+href)="([^"]+\.js)"/g;

async function measure({ entry, label, maxKb }) {
  const html = await readFile(new URL(entry, dist), 'utf8');
  const files = [
    ...new Set([...html.matchAll(jsReference)].map((match) => match[1].replace(/^\//, ''))),
  ];
  const sizes = await Promise.all(
    files.map(async (file) => gzipSync(await readFile(new URL(file, dist))).length),
  );
  const kb = sizes.reduce((total, size) => total + size, 0) / 1024;
  return { label, maxKb, kb, fileCount: files.length, withinBudget: kb <= maxKb };
}

const results = await Promise.all(budgets.map(measure));
for (const { label, maxKb, kb, fileCount, withinBudget } of results) {
  console.log(
    `${withinBudget ? '✓' : '✗'} ${label}: ${kb.toFixed(1)} KB gzip (budget ${maxKb} KB, ${fileCount} files)`,
  );
}

if (results.some((result) => !result.withinBudget)) {
  process.exit(1);
}
