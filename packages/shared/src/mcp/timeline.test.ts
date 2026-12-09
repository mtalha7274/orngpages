import { describe, expect, it } from 'vitest';
import type { ActivityStep, LogEntryDto } from './log';
import { cardLines, cardSentence, stepLineText } from './timeline';

const AT = '2026-12-08T07:51:00.000Z';
const activity = (id: string, steps: ActivityStep[]) =>
  ({
    id,
    author: 'APP',
    kind: 'ACTIVITY',
    text: '',
    data: { steps, lastAt: AT },
    clientName: 'ChatGPT',
    createdAt: AT,
  }) as unknown as LogEntryDto;
const shot: ActivityStep = { tool: 'take_screenshot', label: 'Took a screenshot', at: AT };

describe("a card's detail lines (2026-12-08)", () => {
  it("says a step in the owner's words, whatever label it was saved with", () => {
    const lines = cardLines([activity('a', [shot])]);
    expect(lines.map((line) => line.type === 'step' && stepLineText(line))).toEqual([
      'Took a picture of the page',
    ]);
  });

  it('folds the same call again into one line with a count', () => {
    const entries = [activity('a', [shot, { ...shot, at: '2026-12-08T07:51:05.000Z' }])];
    const lines = cardLines(entries);
    expect(lines.map((line) => line.type === 'step' && stepLineText(line))).toEqual([
      'Took a picture of the page (twice)',
    ]);
  });

  it('keeps each saved change on its own line (each has its Undo)', () => {
    const save = (versionId: string): ActivityStep => ({
      tool: 'edit_file',
      label: 'Changed 1 file',
      at: AT,
      paths: ['src/pages/Home.tsx'],
      versionId,
    });
    const lines = cardLines([activity('a', [save('v1'), save('v2')])]);
    expect(lines).toHaveLength(2);
  });

  it('reads a card as sentences: what the AI did, then what it changed (2026-12-08)', () => {
    const entries = [
      activity('a', [
        { tool: 'create_project', label: 'Created the project', at: AT },
        { tool: 'enable_capability', label: 'Turned on Database and Users', at: AT },
        {
          tool: 'apply_changes',
          label: 'Changed 7 files',
          at: AT,
          paths: ['src/pages/Home.tsx', 'theme.json'],
          versionId: 'v1',
          changes: {
            pages: [{ path: '/', title: 'Home', parts: ['PricingPlans', 'hero'] }],
            theme: true,
            styles: true,
            data: true,
          },
        },
        { tool: 'run_check', label: 'Checked', at: AT },
      ]),
    ];
    expect(cardSentence(entries)).toBe(
      "Created the project and turned on Database and Users. Changed the pricing plans and hero on the home page, the colours and fonts, the site's styles and the data setup.",
    );
    const lines = cardLines(entries);
    expect(lines.map((line) => line.type === 'step' && stepLineText(line))).toEqual([
      'Created the project',
      'Turned on Database and Users',
      "Changed the pricing plans and hero on the home page, the colours and fonts, the site's styles and the data setup",
      'Checked the site for errors',
    ]);
  });

  it('says how many files older saves changed, and pages added or removed', () => {
    const old: ActivityStep = {
      tool: 'write_file',
      label: 'Changed 1 file',
      at: AT,
      paths: ['a.tsx'],
    };
    expect(cardSentence([activity('a', [old])])).toBe('Changed 1 file.');
    const pages: ActivityStep = {
      ...old,
      changes: {
        added: [
          { path: '/faq', title: 'FAQ' },
          { path: '/contact', title: 'Contact' },
        ],
        removed: [{ path: '/old', title: 'Old offers' }],
      },
    };
    expect(cardSentence([activity('a', [pages])])).toBe(
      'Added the FAQ and Contact pages and removed the Old offers page.',
    );
  });
});
