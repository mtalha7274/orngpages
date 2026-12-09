import type { LogAuthor, LogKind } from '@repo/shared/mcp';
import { describe, expect, it } from 'vitest';
import type { LogLine } from './log-format';
import { timelineMarkdown } from './timeline-markdown';

const AT = Date.parse('2026-12-06T13:27:00.000Z');

function line(
  id: string,
  minute: number,
  kind: LogKind,
  text: string,
  over: { author?: LogAuthor; clientName?: string | null; data?: Record<string, unknown> } = {},
): LogLine {
  return {
    id,
    author: over.author ?? 'APP',
    kind,
    clientName: over.clientName === undefined ? 'Claude Code' : over.clientName,
    text,
    data: over.data ?? {},
    readAt: null,
    readByClientName: null,
    createdAt: new Date(AT + minute * 60_000),
  };
}

const step = (
  minute: number,
  tool: string,
  label: string,
  extra: Record<string, unknown> = {},
) => ({
  tool,
  label,
  at: new Date(AT + minute * 60_000).toISOString(),
  ...extra,
});

describe('the downloaded log (MCP-FIRST-PLAN MF11.9)', () => {
  const lines = [
    line('r1', 0, 'REQUEST', 'Make the primary card a little bigger.'),
    line('a1', 1, 'ACTIVITY', 'Read 2 files · Changed 2 files · Checked', {
      data: {
        reads: 2,
        steps: [
          step(1, 'apply_changes', 'Changed 2 files', {
            paths: ['src/sections/SpendDashboard.tsx', 'src/styles.css'],
            versionId: 'v1',
            changes: {
              pages: [{ path: '/', title: 'Home', parts: ['Spend dashboard'] }],
              styles: true,
            },
          }),
          step(3, 'run_check', 'Checked'),
        ],
      },
    }),
    line('m1', 4, 'MESSAGE', 'Done: the balance card is wider.'),
    line('a2', 5, 'ACTIVITY', 'Changed 2 files · Checked', {
      clientName: 'Codex',
      data: {
        steps: [
          step(5, 'apply_changes', 'Changed 2 files', {
            paths: ['src/styles.css'],
            versionId: 'v2',
          }),
          step(6, 'enable_capability', 'Turned on Users'),
        ],
      },
    }),
    line('o1', 60 * 24, 'MESSAGE', 'A to-do app for my team', {
      author: 'OWNER',
      clientName: null,
    }),
  ];

  it("says what each AI changed, as the cards do: the owner's request as theirs, the reply on its card, undone saves", () => {
    const text = timelineMarkdown(
      'Spendly',
      lines,
      new Set(['v2']),
      new Date('2026-12-07T15:00:00Z'),
    );
    expect(text).toBe(
      [
        '# Spendly: changes',
        '',
        'What your AI did on this site and what you asked it, oldest first. Downloaded 2026-12-07 15:00 UTC; times are UTC.',
        '',
        '## 2026-12-06',
        '',
        '### 13:27 · You, in Claude Code',
        '',
        '> Make the primary card a little bigger.',
        '',
        '### 13:28 · Claude Code · worked 2m',
        '',
        'Changed: Home page: Spend dashboard · Site styles',
        '',
        'Details: Worked 2m · Changed 2 files · Checked',
        '- 13:28 Changed 2 files: `src/sections/SpendDashboard.tsx`, `src/styles.css`',
        '- 13:30 Checked',
        '',
        'Claude Code said:',
        '',
        '> Done: the balance card is wider.',
        '',
        '### 13:32 · Codex · worked 1m · undone',
        '',
        'Changed 1 file',
        'Also: Turned on Users',
        '',
        'Details: Worked 1m · Changed 1 file · Turned on Users',
        '- 13:32 Changed 2 files: `src/styles.css` (undone)',
        '- 13:33 Turned on Users',
        '',
        '## 2026-12-07',
        '',
        '### 13:27 · You',
        '',
        '> A to-do app for my team',
        '',
      ].join('\n'),
    );
  });

  it('has the picture and the notes along the way, as the card does', () => {
    const text = timelineMarkdown(
      'Spendly',
      [
        line('a1', 0, 'ACTIVITY', 'Changed 1 file', {
          data: {
            picture: {
              url: 'https://assets.example.test/p.webp',
              path: '/pricing',
              versionId: 'v1',
              at: '',
            },
            steps: [
              step(0, 'write_file', 'Changed 1 file', {
                paths: ['src/Pricing.tsx'],
                versionId: 'v1',
              }),
            ],
          },
        }),
        line('p1', 1, 'PROGRESS', 'Plans next.\nThen the FAQ.'),
      ],
      new Set(),
    );
    expect(text).toContain('Picture of /pricing: https://assets.example.test/p.webp');
    expect(text).toContain(
      '- 13:27 Changed 1 file: `src/Pricing.tsx`\n- 13:28 Note: Plans next. Then the FAQ.',
    );
  });

  it('says so when there is nothing yet', () => {
    expect(timelineMarkdown('Spendly', [], new Set())).toContain('Nothing yet.');
  });
});
