// F3.6.7: renders the demo site from dist in a light and a dark theme, serves it the way the site host does (gzip),
// and fails unless every Lighthouse category scores at least 95. Run `pnpm build` first.
// Uses CHROME_PATH when set (CI points it at Playwright's Chromium).
/* oxlint-disable no-await-in-loop -- presets are audited one at a time, each with its own Chrome */
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { THEME_PRESETS } from '@repo/shared';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { DEMO_PAGE_SECTIONS, FIXTURE_ASSETS, FIXTURE_SETTINGS } from '../dist/fixtures/index.mjs';
import { renderSiteToHtml } from '../dist/server/index.mjs';

const MIN_SCORE = 95;
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];
const PRESETS = ['fresh-water', 'midnight-premium'];

async function serve(render) {
  let files = new Map();
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
      .replace(/^\/$/, '/index.html')
      .slice(1);
    const file = files.get(path) ?? files.get('404.html');
    const body = gzipSync(file.body);
    response.writeHead(files.has(path) ? 200 : 404, {
      'content-type': file.contentType,
      'content-encoding': 'gzip',
      'cache-control': 'public, max-age=300',
    });
    response.end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  files = new Map(render(url).map((file) => [file.path, file]));
  return { url, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function audit(presetId) {
  const theme = THEME_PRESETS.find((preset) => preset.id === presetId).theme;
  const site = await serve(
    (siteUrl) =>
      renderSiteToHtml(
        {
          theme,
          siteSettings: FIXTURE_SETTINGS,
          seo: {},
          sections: DEMO_PAGE_SECTIONS,
          assets: FIXTURE_ASSETS,
        },
        { siteUrl, publishedAt: new Date('2026-09-14T12:00:00Z') },
      ).files,
  );
  const chrome = await chromeLauncher.launch({
    chromePath: process.env.CHROME_PATH || undefined,
    chromeFlags: ['--headless=new', '--no-sandbox'],
  });
  try {
    const result = await lighthouse(`${site.url}/`, {
      port: chrome.port,
      output: 'json',
      logLevel: 'error',
      onlyCategories: CATEGORIES,
    });
    return result.lhr;
  } finally {
    chrome.kill();
    await site.close();
  }
}

let failed = false;
for (const presetId of PRESETS) {
  const report = await audit(presetId);
  const scores = CATEGORIES.map((id) => [
    id,
    Math.round((report.categories[id]?.score ?? 0) * 100),
  ]);
  console.log(`${presetId}: ${scores.map(([id, score]) => `${id} ${score}`).join(' · ')}`);
  for (const [id, score] of scores) {
    if (score < MIN_SCORE) {
      failed = true;
      const weak = report.categories[id].auditRefs
        .map((ref) => report.audits[ref.id])
        .filter((item) => typeof item.score === 'number' && item.score < 0.9);
      console.error(
        `  ✗ ${id} ${score} < ${MIN_SCORE}: ${weak.map((item) => `${item.id} (${item.displayValue ?? item.score})`).join(', ')}`,
      );
    }
  }
}
process.exitCode = failed ? 1 : 0;
