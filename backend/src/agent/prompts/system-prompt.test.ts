import { createHash } from 'node:crypto';
import { BACKEND_CONFIG_PATH, backendConfigFile } from '@repo/shared/backend';
import { describe, expect, it } from 'vitest';
import { LANES } from '../runner/lanes';
import { appReferenceSampleText, appReferenceText } from '../../code/app-reference';
import { SUPABASE_PROJECT_NOTE, usesAppData } from './fragments';
import {
  installFactsText,
  loadFirstBuildPrompt,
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

describe('a project on its owner’s Supabase (EXTERNAL-BACKEND-PLAN EB3.1, EB0.10)', () => {
  const marker = [
    BACKEND_CONFIG_PATH,
    backendConfigFile('abcdefghijklmnopqrst', `sb_publishable_${'0a'.repeat(8)}`),
  ] as const;
  const app = { intakeAnswers: { intent: { kind: 'app' } }, capabilities: [] } as never;

  it('gets the note instead of the built-in backend reference', () => {
    expect(usesAppData(app, new Map())).toBe(true);
    expect(usesAppData(app, new Map([marker]))).toBe(false);
    expect(usesAppData(app, new Map([marker, ['app/schema.json', '{}']]))).toBe(true);
    expect(SUPABASE_PROJECT_NOTE).toContain('connected AI app');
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
        "build": "59ab0323d887c524",
        "quick": "1a05b164655ea350",
        "reference": "447d9c016e9f4502",
        "sample": "fa5a9c1b253f1c3d",
      }
    `);
    for (const text of [loadSystemPrompt('build'), appReferenceText()])
      expect(text).not.toContain('supabase-js');
  });
});
