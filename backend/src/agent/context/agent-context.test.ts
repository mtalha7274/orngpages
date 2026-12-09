import type { AgentUIMessage } from '@repo/shared/agent';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { selectCompactionBoundary } from './compaction-boundary';
import { MAX_SUMMARY_TOKENS } from './compaction.service';
import {
  EARLIER_REQUESTS_HEADING,
  earlierRequests,
  earlierRequestsBlock,
  filesNamedIn,
  lastRuns,
  textIndex,
} from './context-builder';

function turn(index: number, ownerText: string, size = 100): AgentUIMessage[] {
  const meta = (role: string) => ({
    createdAt: new Date(Date.UTC(2026, 9, 25, 10, index, role === 'user' ? 0 : 30)).toISOString(),
    runId: `r${index}`,
    status: 'complete' as const,
    sectionRefs: [],
    attachmentAssetIds: [],
    textFiles: [],
    optionId: null,
  });
  return [
    {
      id: `u${index}`,
      role: 'user',
      parts: [{ type: 'text', text: ownerText }],
      metadata: meta('user'),
    },
    {
      id: `a${index}`,
      role: 'assistant',
      parts: [{ type: 'text', text: 'x'.repeat(size) }],
      metadata: meta('assistant'),
    },
  ];
}

describe('AGENT-CONTEXT-PLAN AC6: no turn falls between the window and the summary', () => {
  const chat = [
    ...turn(1, 'Never use purple anywhere, I hate it.'),
    ...turn(2, 'Change the headline to Crystal clear pools.'),
    ...turn(3, 'Add our phone 0300 1234567 to the footer.'),
    ...turn(4, 'Make the buttons rounder.'),
    ...turn(5, 'Swap the hero photo.'),
    ...turn(6, 'Now add a FAQ section.'),
  ];

  it('keeps turn 1 in the context at turn 6, with no compaction yet', () => {
    const shown = lastRuns(chat, 2).map((message) => message.id);
    expect(shown).not.toContain('u1');
    const block = earlierRequestsBlock(earlierRequests(chat, 2));
    expect(block.startsWith(EARLIER_REQUESTS_HEADING)).toBe(true);
    expect(block).toContain('Never use purple anywhere');
    expect(block).toContain('0300 1234567');
    // The window's own turns aren't repeated.
    expect(block).not.toContain('Now add a FAQ section');
    expect(block).not.toContain('Swap the hero photo');
  });

  it('is empty once a summary covers the older turns', () => {
    expect(earlierRequestsBlock(earlierRequests(chat.slice(-4), 2))).toBe('');
  });

  it('cuts the oldest first past its cap, and only grows at its end between turns', () => {
    const long = Array.from({ length: 40 }, (_, index) =>
      turn(index, `Request ${index}: ${'words '.repeat(60)}`),
    ).flat();
    const block = earlierRequestsBlock(earlierRequests(long, 2));
    expect(block).not.toContain('Request 0:');
    expect(block).toContain('Request 37:');
    const before = earlierRequestsBlock(earlierRequests(chat.slice(0, 10), 2));
    const after = earlierRequestsBlock(earlierRequests(chat, 2));
    expect(after.startsWith(before)).toBe(true);
  });
});

describe('AC2.1: files the message names', () => {
  const files = new Map([
    [
      'site.json',
      JSON.stringify({
        name: 'Blue Lagoon',
        locale: 'en',
        pages: [
          { path: '/', file: 'src/pages/Home.tsx', title: 'Home', inNav: true },
          { path: '/services', file: 'src/pages/Services.tsx', title: 'Services', inNav: true },
        ],
      }),
    ],
    ['src/pages/Home.tsx', 'export default function Home() {}'],
    ['src/pages/Services.tsx', 'export default function Services() {}'],
    ['src/sections/PricingTable.tsx', 'export default function PricingTable() {}'],
    ['src/components/ui/button.tsx', 'export function Button() {}'],
  ]);

  it('finds a page by its title and a section by its name', () => {
    expect(filesNamedIn('Put the pricing table on the services page', files).toSorted()).toEqual([
      'src/pages/Services.tsx',
      'src/sections/PricingTable.tsx',
    ]);
  });

  it('adds nothing for a message that names no file (AC2.2)', () => {
    expect(filesNamedIn('Hi! How much does a custom domain cost?', files)).toEqual([]);
    expect(filesNamedIn('make the button bigger', files)).toEqual([]);
  });
});

describe('AC2.4: the text index lists every language and long text', () => {
  it('lists Urdu copy, cuts long text and keeps a paragraph on its own lines', () => {
    const files = new Map([
      [
        'src/sections/Hero.tsx',
        `export default function Hero() {
  return (
    <section>
      <h1>صاف ستھرے سوئمنگ پول</h1>
      <p>${'Weekly visits and honest prices. '.repeat(6)}</p>
      <p>
        We clean pools across the city,
        every week of the year.
      </p>
    </section>
  );
}`,
      ],
    ]);
    const index = textIndex(files);
    expect(index).toContain('صاف ستھرے سوئمنگ پول');
    expect(index).toContain('"Weekly visits and honest prices. Weekly');
    expect(index).toContain('…');
    expect(index).toContain('We clean pools across the city,…');
  });
});

describe('AC1: compaction keeps what matters', () => {
  it('leaves room for the summary in the kept share', () => {
    const chat = Array.from({ length: 12 }, (_, index) => turn(index, 'x', 3_500)).flat();
    const without = selectCompactionBoundary(chat, 60_000).kept.length;
    const withRoom = selectCompactionBoundary(chat, 60_000, MAX_SUMMARY_TOKENS).kept.length;
    expect(withRoom).toBeLessThan(without);
  });

  it('asks for facts, decisions and open requests first, and never drops them to save words', () => {
    const prompt = readFileSync(join(__dirname, '../prompts/compaction.v3.md'), 'utf8');
    const headings = [...prompt.matchAll(/^## (.+)$/gm)].map((match) => match[1]);
    expect(headings.slice(0, 3)).toEqual([
      'Facts the owner gave',
      'Decisions and preferences',
      'Asked for and not done yet',
    ]);
    expect(prompt).toContain('never drop a fact, a\n  decision or an unfinished request');
  });
});
