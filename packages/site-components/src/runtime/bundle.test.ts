// @vitest-environment node
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildRuntimeScript, generatedRuntimeModule } from '../../scripts/build-assets.mjs';
import { CLONE_RUNTIME_SCRIPT, RUNTIME_SCRIPT } from './script.generated';

describe('runtime bundle', () => {
  // 2.5 KB since ANALYTICS-SEO-PLAN AS2: counting visits (owner opt-out, app route patterns, prerender and
  // back/forward cache handling) added about 370 bytes. 2.75 KB since CLONE-IMPORT-PLAN LF2.2: forms in steps and checkbox
  // groups added about 130 bytes.
  it('is up to date (run `pnpm build:assets` if this fails) and within 2.75 KB gzip', async () => {
    const fresh = await buildRuntimeScript();
    const clone = await buildRuntimeScript('clone-main');
    expect(generatedRuntimeModule(RUNTIME_SCRIPT, CLONE_RUNTIME_SCRIPT)).toBe(
      generatedRuntimeModule(fresh, clone),
    );
    expect(RUNTIME_SCRIPT.length).toBeGreaterThan(100);
    expect(gzipSync(RUNTIME_SCRIPT).length).toBeLessThanOrEqual(2816);
    // CLONE-ORIGINAL-PLAN CO5: the clone replay, on cloned pages only.
    expect(gzipSync(CLONE_RUNTIME_SCRIPT).length).toBeLessThanOrEqual(4096);
  }, 30_000);
});
