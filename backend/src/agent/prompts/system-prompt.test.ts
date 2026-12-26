import { createHash } from 'node:crypto';
import { BACKEND_CONFIG_PATH, backendConfigFile } from '@repo/shared/backend';
import { describe, expect, it } from 'vitest';
import { LANES } from '../runner/lanes';
import { PLANNER_PROMPT_VERSION } from '../runner/planner';
import { appReferenceSampleText, appReferenceText } from '../../code/app-reference';
import { NO_BACKEND_NOTE, supabaseText } from './backend-text';
import { hasStore, projectKind, usesAppData } from './fragments';
import {
  installFactsText,
  loadFirstBuildPrompt,
  loadPrompt,
  loadSystemPrompt,
  promptVersionFor,
} from './system-prompt';

describe('the price list on a single-owner install (OPEN-SOURCE-PLAN OS1.4)', () => {
  it('says there are no plans, prices or limits, and names none of ours', () => {
    const prompt = loadSystemPrompt('quick', 'website', 'css', installFactsText());
    expect(prompt).toContain("This is the owner's own install");
    expect(prompt).not.toMatch(/\$\d/);
  });
});

describe('lane prompts', () => {
  it.each(Object.keys(LANES) as (keyof typeof LANES)[])('%s has its addendum on disk', (lane) => {
    expect(loadSystemPrompt(lane).length).toBeGreaterThan(1_000);
    expect(promptVersionFor(lane)).toMatch(new RegExp(`\\+${lane}\\.v\\d+\\+fragments\\.v\\d+$`));
  });

  it('shows how each kit export is used (FOLLOW-THROUGH-PLAN T4.1)', () => {
    const prompt = loadSystemPrompt('quick');
    expect(prompt).not.toContain('{{KIT_REFERENCE}}');
    expect(prompt).toContain('<Link to="/services"');
    expect(prompt).toContain('formKey="contact"');
  });

  it('build lane names distinct design directions', () => {
    expect(loadSystemPrompt('build')).toContain('Current look');
  });

  it('gives app screens their own brief (CLEAN-APPS-PLAN CL1.1)', () => {
    expect(loadSystemPrompt('build', 'app')).toContain('App screens: a clean product UI');
    expect(loadSystemPrompt('build', 'app')).not.toContain('Design brief: websites');
    expect(loadSystemPrompt('build', 'mixed')).toContain('Design brief: websites');
    expect(loadSystemPrompt('quick', 'website')).not.toContain('App screens');
  });

  it('describes styles.css by how the project is styled (BQ3.7)', () => {
    const tailwind = loadSystemPrompt('build', 'website', 'tailwind');
    expect(tailwind).toContain('Styling: Tailwind CSS');
    expect(tailwind).toContain('@import "tailwindcss";');
    expect(tailwind).not.toContain('{{STYLES_LINE}}');
    const css = loadSystemPrompt('quick');
    expect(css).toContain('`--c-primary`, `--c-primary-fg`');
    expect(css).not.toContain('Styling: Tailwind CSS');
  });

  // BUILDER-QUALITY-PLAN BQ7.5: the prompt only shrinks from here (2026-10-17 sizes: quick 13.8–19.4k characters,
  // build 19.3–24.9k). Growing past a budget is a decision: raise it here with the reason.
  // 2026-11-07, quick 20,000 to 20,400: CHAT-ATTACHMENTS-PLAN FA5.3's rule on attached files (the quick lane was within
  // 20 characters of its budget).
  // 2026-11-09, quick 20,400 to 21,000: BUILDER-ENHANCEMENTS EN8's five embed lines in the kit reference (about 590
  // characters; the largest quick prompt had 96 to spare).
  // 2026-11-16, quick 21,000 to 21,300: CLONE-IMPORT-PLAN LF2.4's `<LeadForm fields>` and `steps` in the kit reference
  // (about 460 characters), so the agent builds the form each business needs.
  // 2026-11-17, quick 21,300 to 21,600: CLONE-IMPORT-PLAN CN5.3's `<LeadForm>` look options (labels, columns, classes)
  // in the kit reference (about 360 characters), so a cloned or designed form can match the original.
  it.each([
    ['quick', 21_600],
    ['build', 25_500],
  ] as const)('keeps the %s lane prompt within its budget', (lane, budget) => {
    for (const kind of ['website', 'app', 'mixed'] as const) {
      for (const styling of ['css', 'tailwind'] as const) {
        expect(loadSystemPrompt(lane, kind, styling).length).toBeLessThanOrEqual(budget);
      }
    }
    // 2026-11-10, app reference 13,000 to 13,400: BUILDER-ENHANCEMENTS J4's three lines on app/seed.json (the sample
    // people the preview opens with), which replace the first build's add_records step; the efficient-setup line
    // shrank to make room.
    expect(appReferenceText().length).toBeLessThanOrEqual(13_400);
    // EB9.4: without the retired store's islands.
    expect(appReferenceText({ store: false }).length).toBeLessThanOrEqual(12_000);
  });

  it('keeps the form rule for business websites only, and tells a store about AddToCart and ShopSearch (EN16, EN18)', () => {
    expect(loadSystemPrompt('build', 'website')).toContain(
      'A business website keeps its `<LeadForm>`',
    );
    expect(loadSystemPrompt('quick', 'website')).not.toContain(
      'Never remove or break the `<LeadForm>`',
    );
    const store = loadSystemPrompt('build', 'store', 'tailwind');
    expect(store).not.toContain('keeps its `<LeadForm>`');
    expect(store).toContain('<AddToCart product={product} />');
    expect(store).toContain('<ShopSearch');
    expect(store).not.toContain('where `ProductOptions` adds to cart');
  });

  // EN14: a new project's one-reply first build has a small prompt of its own (about 22k characters before).
  it('keeps the one-reply first build prompt small', () => {
    for (const kind of ['website', 'store', 'app', 'mixed'] as const) {
      const prompt = loadFirstBuildPrompt(kind, 'tailwind');
      expect(prompt).not.toMatch(/\{\{[A-Z_]+\}\}/);
      expect(prompt).toContain('call `write_files` once');
      expect(prompt.length).toBeLessThanOrEqual(16_000);
    }
    expect(promptVersionFor('build', true)).toMatch(/^first-build\.v\d+\+fragments\.v\d+$/);
  });

  // BUILDER-ENHANCEMENTS K1: code writes the "it's ready" line (J8), so the prompt no longer asks for one.
  it('leaves the ready line to code', () => {
    const prompt = loadFirstBuildPrompt('app', 'tailwind');
    expect(prompt).not.toContain('saying their project is ready');
    expect(prompt).toContain('is added for you');
    expect(prompt).not.toContain('verify_project');
  });

  // K1: an app on sample data is taught the screens, the hooks and the seed, never the backend: about a quarter of
  // the full reference (3,400 characters against 13,400).
  it('keeps the backend out of the sample-data reference', () => {
    const sample = appReferenceSampleText();
    expect(sample.length).toBeLessThanOrEqual(3_600);
    for (const backend of [
      '"actions":',
      'exists(',
      '"signup"',
      'participants:',
      'verify_project',
      'add_records',
    ]) {
      expect(sample).not.toContain(backend);
    }
    expect(sample).toContain('app/seed.json');
    expect(sample).toContain("The app's logic lives in the screens");
    expect(sample).toContain("useMutation('tasks')");
  });

  // A £100 bill split three ways left "Ben owes Sam £0.01", and a Pakistani owner's app showed pounds: money is minor
  // units in the site's currency, split with the kit's helper, shown with its formatter.
  it('teaches money in the sample-data reference', () => {
    const sample = appReferenceSampleText();
    expect(sample).toContain('splitAmount(total, count)');
    expect(sample).toContain('formatMoney(n)');
    expect(sample).toContain('never a typed symbol');
    expect(sample).toContain('a balance under 1 is settled');
  });
});

const digest = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

describe('the retired store (STORE-REMOVAL-PLAN SX1, EB9.4)', () => {
  const every = [
    ...(['quick', 'build'] as const).flatMap((lane) =>
      (['website', 'app', 'mixed'] as const).map((kind) => loadSystemPrompt(lane, kind)),
    ),
    ...(['website', 'app', 'mixed'] as const).map((kind) => loadFirstBuildPrompt(kind)),
    loadPrompt(PLANNER_PROMPT_VERSION),
    appReferenceText({ store: false }),
  ];

  it('is in no prompt of a project without one', () => {
    for (const text of every)
      expect(text).not.toMatch(
        /AddToCart|ShopSearch|<Checkout|Add to cart|Settings → Store|catalog/,
      );
  });

  it('keeps its brief and islands where there is one', () => {
    const asked = {
      intakeAnswers: {
        intent: {
          kind: 'website',
          productFirst: true,
          requirements: [{ id: 'shop', capabilities: ['store'] }],
        },
      },
    } as never;
    expect(projectKind(asked)).toBe('website');
    const has = { ...(asked as object), capabilities: ['database', 'store'] } as never;
    expect(projectKind(has)).toBe('store');
    expect(hasStore(has)).toBe(true);
    expect(appReferenceText({ store: true })).toContain('<CartButton />');
  });

  it('no longer calls visitor numbers and team accounts unavailable', () => {
    const line = /\*\*Not available yet:\*\*[^.]*\./.exec(loadSystemPrompt('quick'))![0];
    expect(line).not.toMatch(/analytics|team/);
  });
});

describe('a project on its owner’s Supabase (EXTERNAL-BACKEND-PLAN EB3.1, EB9.4)', () => {
  const marker = [
    BACKEND_CONFIG_PATH,
    backendConfigFile('abcdefghijklmnopqrst', `sb_publishable_${'0a'.repeat(8)}`),
  ] as const;
  const app = { intakeAnswers: { intent: { kind: 'app' } }, capabilities: [] } as never;

  it('gets what the turn may do there instead of the built-in backend reference', () => {
    expect(usesAppData(app, new Map())).toBe(true);
    expect(usesAppData(app, new Map([marker]))).toBe(false);
    expect(usesAppData(app, new Map([marker, ['app/schema.json', '{}']]))).toBe(true);
  });

  it('says what the turn’s tools can do, and never that the chat can’t', () => {
    const build = supabaseText({ get_backend: 1, create_backend: 1 });
    expect(build).toContain('change_database');
    expect(build).not.toMatch(/ownerHint|connectUrl|run_check|take_screenshot|test_app/);
    const quick = supabaseText({ get_backend: 1 });
    expect(quick).toContain('switch_to_build');
    expect(quick.length).toBeLessThanOrEqual(1_400);
    const pages = supabaseText({});
    expect(pages).toContain("can't be changed from here at the moment");
    for (const text of [build, quick, pages, NO_BACKEND_NOTE]) {
      expect(text).not.toContain('connected AI app');
      expect(text).not.toContain('—');
    }
    // Longer than ours (13,400): it carries the samples the gate checks. Raise it only for a reason.
    expect(build.length).toBeLessThanOrEqual(15_500);
  });

  it('changes nothing in what built-in projects are told', () => {
    // A change here means every built-in project's prompt changed. Meant to? Update it.
    expect({
      build: digest(loadSystemPrompt('build')),
      quick: digest(loadSystemPrompt('quick')),
      reference: digest(appReferenceText()),
      sample: digest(appReferenceSampleText()),
    }).toMatchInlineSnapshot(`
      {
        "build": "c4e5927131474ef4",
        "quick": "092f92025166831c",
        "reference": "eac963187a6e123a",
        "sample": "fa5a9c1b253f1c3d",
      }
    `);
    for (const text of [loadSystemPrompt('build'), appReferenceText()])
      expect(text).not.toContain('supabase-js');
  });
});
