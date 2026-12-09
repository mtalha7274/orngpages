import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import {
  DEMO_PAGE_SECTIONS,
  FIXTURE_ASSETS,
  FIXTURE_SETTINGS,
} from '@repo/site-components/fixtures';
import { THEME_PRESETS } from '@repo/shared/theme-presets';
import { describe, expect, it } from 'vitest';
import * as tools0 from '../../agent/attachments/read-attachment.tool';
import * as tools1 from '../../analytics/get-analytics.tool';
import * as tools2 from '../../apps/tools/app.tools';
import * as tools3 from '../../apps/tools/create-ai-key.tool';
import * as tools4 from '../../apps/tools/enable-capability.tool';
import * as tools5 from '../../apps/tools/verify-project.tool';
import * as tools6 from '../../chat/tools/get-domain-status.tool';
import * as tools7 from '../../chat/tools/get-publish-status.tool';
import * as tools8 from '../../chat/tools/import-site.tool';
import * as tools9 from '../../chat/tools/present-options.tool';
import * as tools10 from '../../chat/tools/publish-site.tool';
import * as tools11 from '../../chat/tools/read-link.tool';
import * as tools12 from '../../chat/tools/request-details.tool';
import * as tools13 from '../../chat/tools/search-stock-photos.tool';
import * as tools14 from '../../chat/tools/start-domain-connection.tool';
import * as tools15 from '../../chat/tools/switch-to-build.tool';
import * as tools16 from '../../chat/tools/update-plan.tool';
import * as tools17 from '../../chat/tools/update-site-settings.tool';
import * as tools18 from '../../code/tools/block.tools';
import * as tools19 from '../../code/tools/code.tools';
import * as tools20 from '../../code/tools/search.tools';
import * as tools21 from '../../seo/seo-review.tool';
import type { DiscoveryService } from '@nestjs/core';
import type { FeatureIntentService } from '../../apps/feature-intent.service';
import type { StoreContractService } from '../../apps/store/store-contract';
import { AGENT_TOOL_METADATA } from '../../chat/tools/agent-tool.decorator';
import type { ToolContext } from '../../chat/tools/agent-tool.interface';
import { ToolRegistry } from '../../chat/tools/tool-registry.service';
import {
  appReferenceSampleText,
  appReferenceStoreText,
  appReferenceText,
} from '../../code/app-reference';
import { SiteBuildService } from '../../code/build/site-build.service';
import type { CodeStoreService } from '../../code/code-store.service';
import { sectionsToCode } from '../../code/convert/sections-to-code';
import { runSaveGate } from '../../code/save-gate';
import { syncScaffold } from '../../code/scaffold';
import { CheckSiteTool, ListFilesTool, ReadFileTool } from '../../code/tools/code.tools';
import { loadFirstBuildPrompt, loadSystemPrompt, promptVersionFor } from '../prompts/system-prompt';
import { APP_LANE_TOOLS, LANES } from '../runner/lanes';
import { toModelSchema } from '../tools/model-schema';

/**
 * MCP-SERVER-PLAN MC1 (MC-T1 to MC-T4): our agent's surface, pinned before any code was shared with the MCP server.
 * Recorded on 2026-11-26 from master before MC2. Every MCP change must leave these byte for byte; a diff here means
 * our own agent changed. Update a golden file only for a deliberate agent change, never for MCP work.
 */

const GOLDEN = './__golden__';
const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

// Every module that declares `@AgentTool()` providers; the first test fails if a new one isn't listed here.
const TOOL_MODULES: Record<string, Record<string, unknown>> = {
  'agent/attachments/read-attachment.tool.ts': tools0,
  'analytics/get-analytics.tool.ts': tools1,
  'apps/tools/app.tools.ts': tools2,
  'apps/tools/create-ai-key.tool.ts': tools3,
  'apps/tools/enable-capability.tool.ts': tools4,
  'apps/tools/verify-project.tool.ts': tools5,
  'chat/tools/get-domain-status.tool.ts': tools6,
  'chat/tools/get-publish-status.tool.ts': tools7,
  'chat/tools/import-site.tool.ts': tools8,
  'chat/tools/present-options.tool.ts': tools9,
  'chat/tools/publish-site.tool.ts': tools10,
  'chat/tools/read-link.tool.ts': tools11,
  'chat/tools/request-details.tool.ts': tools12,
  'chat/tools/search-stock-photos.tool.ts': tools13,
  'chat/tools/start-domain-connection.tool.ts': tools14,
  'chat/tools/switch-to-build.tool.ts': tools15,
  'chat/tools/update-plan.tool.ts': tools16,
  'chat/tools/update-site-settings.tool.ts': tools17,
  'code/tools/block.tools.ts': tools18,
  'code/tools/code.tools.ts': tools19,
  'code/tools/search.tools.ts': tools20,
  'seo/seo-review.tool.ts': tools21,
};

function registry(): ToolRegistry {
  const wrappers = Object.values(TOOL_MODULES)
    .flatMap((exports) => Object.values(exports))
    .filter(
      (value): value is new (...args: unknown[]) => object =>
        typeof value === 'function' && Reflect.getMetadata(AGENT_TOOL_METADATA, value) === true,
    )
    // The tools only keep their dependencies in the constructor; their names, descriptions and inputs are fields.
    .map((metatype) => ({ metatype, instance: Reflect.construct(metatype, []) }));
  const discovery = { getProviders: () => wrappers } as unknown as DiscoveryService;
  const tools = new ToolRegistry(discovery);
  tools.onModuleInit();
  return tools;
}

async function fixtureFiles(): Promise<Map<string, string>> {
  const files = new Map(
    Object.entries(
      await sectionsToCode(
        {
          theme: THEME_PRESETS[0]!.theme,
          siteSettings: FIXTURE_SETTINGS,
          seo: {},
          sections: DEMO_PAGE_SECTIONS,
          assets: FIXTURE_ASSETS,
        },
        2026,
      ),
    ),
  );
  syncScaffold(files);
  return files;
}

/** A section with a type error and an unknown import: what a broken write looks like to the build. */
function broken(files: Map<string, string>): { path: string; next: Map<string, string> } {
  const path = [...files.keys()].find((file) => file.startsWith('src/sections/'))!;
  const next = new Map(files);
  next.set(
    path,
    `import { Nope } from 'left-pad';\nexport default function Broken() {\n  return <section data-section-id="broken"><Nope />{undefinedThing}</section>;\n}\n`,
  );
  return { path, next };
}

function fakeStore(files: Map<string, string>, builder: SiteBuildService): CodeStoreService {
  return {
    readFiles: () => Promise.resolve(new Map(files)),
    buildCurrent: () => builder.build(files, { mode: 'static', year: 2026 }),
    head: () => Promise.resolve({ versionId: 'golden-version', contentVersion: 7 }),
  } as unknown as CodeStoreService;
}

function checker(store: CodeStoreService): CheckSiteTool {
  return new CheckSiteTool(
    store,
    { verification: () => Promise.resolve([]) } as unknown as FeatureIntentService,
    { problems: () => Promise.resolve([]) } as unknown as StoreContractService,
  );
}

const CTX = {
  project: {
    id: 'golden-project',
    userId: 'golden-user',
    intakeAnswers: {},
    firstBuildCompletedAt: new Date(0),
  },
  user: { id: 'golden-user' },
  runId: 'golden-run-without-draft',
  toolCallId: 'golden-call',
  clientTimezone: 'UTC',
  sectionRefs: [],
  explicitPublishIntent: false,
} as unknown as ToolContext;

describe('agent surface (golden, MCP-SERVER-PLAN MC1)', () => {
  it('MC-T1: the tool list the model sees is unchanged', async () => {
    const declaring = execFileSync('grep', ['-rlE', '^@AgentTool\\(\\)', 'src', '--include=*.ts'], {
      cwd: join(__dirname, '../../..'),
      encoding: 'utf8',
    })
      .split('\n')
      .filter((path) => path && !path.endsWith('.test.ts'))
      .map((path) => path.replace(/^src\//, ''))
      .toSorted();
    expect(Object.keys(TOOL_MODULES).toSorted()).toEqual(declaring);
    const tools = registry();
    const surface = tools.list().map((tool) => ({
      name: tool.name,
      kind: tool.kind,
      maxResultChars: tool.maxResultChars ?? null,
      endsTurn: tool.endsTurn ?? false,
      untrustedFields: tool.untrustedFields ?? [],
      description: tool.description,
    }));
    const definitions = tools.toolDefinitions().map((def) => ({
      name: def.name,
      description: def.description,
      parameters: def.parameters,
      modelParameters: toModelSchema(def.parameters),
    }));
    await expect(json(surface)).toMatchFileSnapshot(`${GOLDEN}/tools.json`);
    await expect(json(definitions)).toMatchFileSnapshot(`${GOLDEN}/tool-definitions.json`);
    await expect(
      json({
        lanes: Object.fromEntries(Object.entries(LANES).map(([lane, config]) => [lane, config])),
        appLaneTools: APP_LANE_TOOLS,
      }),
    ).toMatchFileSnapshot(`${GOLDEN}/lanes.json`);
  });

  it('MC-T2: every system prompt is unchanged', async () => {
    const prompts: Record<string, { version: string; length: number; sha256: string }> = {};
    const texts: string[] = [];
    for (const lane of Object.keys(LANES) as (keyof typeof LANES)[]) {
      for (const kind of ['website', 'store', 'app', 'mixed'] as const) {
        for (const styling of ['css', 'tailwind'] as const) {
          const text = loadSystemPrompt(lane, kind, styling);
          prompts[`${lane}/${kind}/${styling}`] = {
            version: promptVersionFor(lane),
            length: text.length,
            sha256: sha(text),
          };
          if (kind === 'website' && styling === 'tailwind') texts.push(`### ${lane}\n\n${text}`);
        }
      }
    }
    for (const kind of ['website', 'store', 'app', 'mixed'] as const) {
      for (const styling of ['css', 'tailwind'] as const) {
        const text = loadFirstBuildPrompt(kind, styling);
        prompts[`first-build/${kind}/${styling}`] = {
          version: promptVersionFor('build', true),
          length: text.length,
          sha256: sha(text),
        };
      }
    }
    for (const [name, text] of [
      ['app-reference', appReferenceText()],
      ['app-reference-sample', appReferenceSampleText()],
      ['app-reference-store', appReferenceStoreText()],
    ] as const) {
      prompts[name] = { version: '-', length: text.length, sha256: sha(text) };
    }
    await expect(json(prompts)).toMatchFileSnapshot(`${GOLDEN}/prompts.json`);
    // The two most used prompts in full, so a diff shows what changed.
    await expect(texts.join('\n\n')).toMatchFileSnapshot(`${GOLDEN}/prompts-website-tailwind.md`);
  });

  it('MC-T3: list_files, read_file and check_site answer the same on a fixed project', async () => {
    const builder = new SiteBuildService();
    const files = await fixtureFiles();
    const store = fakeStore(files, builder);
    const listed = await new ListFilesTool(store, undefined as never).execute(CTX);
    const reader = new ReadFileTool(store, undefined as never);
    const reads = await Promise.all(
      [
        'site.json',
        [...files.keys()].find((path) => path.startsWith('src/sections/'))!,
        'nope.tsx',
      ].map((path) => reader.execute(CTX, { path })),
    );
    const paged = await reader.execute(CTX, {
      path: 'src/styles.css',
      offset: 2,
      limit: 3,
    });
    const checked = await checker(store).execute(CTX);
    const checkedBroken = await checker(fakeStore(broken(files).next, builder)).execute(CTX);
    await expect(json({ listed, reads, paged, checked, checkedBroken })).toMatchFileSnapshot(
      `${GOLDEN}/tool-results.json`,
    );
  }, 120_000);

  it('MC-T4: the build and the save gate report the same', async () => {
    const builder = new SiteBuildService();
    const files = await fixtureFiles();
    const build = await builder.build(files, { mode: 'static', year: 2026 });
    const { next } = broken(files);
    const gate = await runSaveGate({
      builder,
      current: files,
      next,
      syntaxProblems: [],
      forgiving: false,
      isLocked: () => false,
      allowedImageHosts: ['images.pexels.com', 'assets.example.test'],
    });
    await expect(
      json({
        build: {
          ok: build.ok,
          diagnostics: build.diagnostics,
          warnings: build.warnings,
          pages: Object.fromEntries(
            Object.entries(build.pages).map(([path, html]) => [path, sha(html)]),
          ),
          formKeys: build.formKeys,
          // esbuild's `// ../../entry.ts` comments hold the path to the checkout, so the hash would change with the folder.
          js: build.ok ? sha(build.js.replaceAll(/^\s*\/\/ (?:\.\.\/)+.*$/gm, '')) : null,
          css: build.ok ? sha(build.css) : null,
        },
        gate: gate.ok
          ? { ok: true }
          : { ok: false, stage: gate.stage, diagnostics: gate.diagnostics },
      }),
    ).toMatchFileSnapshot(`${GOLDEN}/build.json`);
  }, 120_000);
});
