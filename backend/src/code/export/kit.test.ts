import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { PRODUCT_NAME } from '@repo/shared';
import * as admin from '@repo/shared/admin';
import { BANNED_CODE, SAMPLE_RULES } from '@repo/shared/app';
import { describe, expect, it } from 'vitest';
import { envGroups } from '../../config/env.schema';
import { siteComponentsDir } from '../build/vendor';
import { bundleExportNames, KIT_DIR, loadKitExport, standaloneDeclarations } from './kit';
import { EXPORT_DEPENDENCIES, EXPORT_DEV_DEPENDENCIES, SUPABASE_JS_VERSION } from './pins';

/** CODE-EXPORT-PLAN CE2.1, CE2.11: the exported kit, and that it carries nothing private. */

describe('exported kit (CE2.1, CE2.11)', () => {
  it('contains no agent prompt text, admin schema names or env names', async () => {
    const { files } = await loadKitExport();
    const shipped = Object.entries(files)
      .filter(([path]) => /\.(?:js|ts|css|json)$/.test(path))
      .map(([, content]) => content)
      .join('\n');
    const prompt = [...BANNED_CODE.map((rule) => rule.message), ...SAMPLE_RULES].filter(
      (text) => text.length > 30,
    );
    expect(prompt.filter((text) => shipped.includes(text.slice(0, 60)))).toEqual([]);
    const markers = ['add_records', 'edit_files', 'update_theme', 'BANNED_CODE', 'agent-rules'];
    expect(markers.filter((marker) => shipped.includes(marker))).toEqual([]);
    expect(Object.keys(admin).filter((name) => name.length > 6 && shipped.includes(name))).toEqual(
      [],
    );
    const envNames = Object.values(envGroups).flatMap((group) =>
      Object.keys((group as { shape: Record<string, unknown> }).shape),
    );
    expect(
      envNames.filter(
        (name) =>
          name.includes('_') && name !== 'NODE_ENV' && new RegExp(`\\b${name}\\b`).test(shipped),
      ),
    ).toEqual([]);
    // CE0.5, CE7.3: the MIT text with its copyright holder ships in every download and push.
    const license = files[`${KIT_DIR}/LICENSE`]!;
    expect(license).toContain('MIT License');
    expect(license).toContain(`Copyright (c) 2026 ${PRODUCT_NAME}`);
    expect(license).toContain(
      'The above copyright notice and this permission notice shall be included in all copies',
    );
    expect(JSON.parse(files[`${KIT_DIR}/package.json`]!).license).toBe('MIT');
    expect(files[`${KIT_DIR}/THIRD_PARTY_NOTICES.md`]).toContain('simple-icons');
  }, 60_000);

  it('declares every export of the bundle, with no private imports', async () => {
    const { files } = await loadKitExport();
    const dts = files[`${KIT_DIR}/index.d.ts`]!;
    expect(dts).not.toMatch(/from "(?:@repo\/|\.\.?\/)/);
    const declared = new Set(
      [...dts.matchAll(/export (?:declare )?(?:function|const|interface|type) (\w+)/g)].map(
        (m) => m[1],
      ),
    );
    for (const block of dts.matchAll(/export \{([^}]*)\}/g)) {
      for (const part of block[1]!.split(',')) {
        declared.add(
          part
            .trim()
            .replace(/^type\s+/, '')
            .split(/\s+as\s+/)
            .at(-1),
        );
      }
    }
    expect(
      bundleExportNames(files[`${KIT_DIR}/index.js`]!).filter((name) => !declared.has(name)),
    ).toEqual([]);
  }, 60_000);

  it('turns the package declarations standalone', () => {
    const source = [
      'import { n as KitRecord } from "../context-abc.mjs";',
      'import { ServiceIcon, SiteManifest } from "@repo/shared";',
      'import { AppUser } from "@repo/shared/app";',
      '//#region x',
      'export declare function f(a: KitRecord, b: ServiceIcon, c: SiteManifest, d: AppUser): void;',
    ].join('\n');
    const out = standaloneDeclarations(source)!;
    expect(out).toContain('type KitRecord =');
    expect(out).toContain('type ServiceIcon =');
    expect(out).toContain('interface AppUser');
    expect(out).not.toContain('#region');
    expect(out).not.toContain('@repo/');
  });
});

/** The installed version of a package, as seen from a workspace folder; null when it isn't installed there. */
function installed(name: string, from: string): string | null {
  let dir: string;
  try {
    dir = dirname(require.resolve(name, { paths: [from] }));
  } catch {
    return null;
  }
  while (!existsSync(join(dir, 'package.json')) || !dir.endsWith(name.split('/').at(-1)!)) {
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { version: string })
    .version;
}

describe('export pins (CE2.3)', () => {
  it('match the versions our own build uses', () => {
    const kit = siteComponentsDir();
    const runtime = Object.fromEntries(
      Object.keys(EXPORT_DEPENDENCIES).map((name) => [name, installed(name, kit)]),
    );
    expect(runtime).toEqual(EXPORT_DEPENDENCIES);
    expect(installed('@supabase/supabase-js', kit)).toBe(SUPABASE_JS_VERSION);
    const frontend = join(kit, '../../frontend');
    // The toolchain as the dashboard builds with it (tailwindcss as the site build compiles it).
    const tools = Object.fromEntries(
      Object.entries(EXPORT_DEV_DEPENDENCIES).map(([name, pinned]) => [
        name,
        installed(name, name === 'tailwindcss' ? process.cwd() : frontend) ?? pinned,
      ]),
    );
    expect(tools).toEqual(EXPORT_DEV_DEPENDENCIES);
  });
});
