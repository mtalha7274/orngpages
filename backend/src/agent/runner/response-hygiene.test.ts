import { describe, expect, it } from 'vitest';
import { createTextGuard, sanitizeAssistantText } from './response-hygiene';
import { shownText } from './stages/stream';

describe('sanitizeAssistantText (B9.7.1)', () => {
  it('strips a bare UUID', () => {
    expect(
      sanitizeAssistantText('Updated section 018f4c2e-5e3b-7c3a-9c2e-1a2b3c4d5e6f for you.'),
    ).toBe('Updated section for you.');
  });

  it('strips a bracketed internal reference', () => {
    expect(sanitizeAssistantText('I updated [s3] for you.')).toBe('I updated for you.');
  });

  it('keeps an https link', () => {
    expect(sanitizeAssistantText('See it live at [your site](https://example.com).')).toBe(
      'See it live at [your site](https://example.com).',
    );
  });

  it('keeps a mailto and tel link', () => {
    const text = 'Reach us at [email](mailto:hi@example.com) or [call](tel:+15125550142).';
    expect(sanitizeAssistantText(text)).toBe(text);
  });

  it('drops a disallowed-scheme link, keeping only the label', () => {
    expect(sanitizeAssistantText('Click [here](javascript:doEvil) now.')).toBe('Click here now.');
  });

  it('collapses excess whitespace left behind by stripping', () => {
    expect(sanitizeAssistantText('Done  018f4c2e-5e3b-7c3a-9c2e-1a2b3c4d5e6f  for you.')).toBe(
      'Done for you.',
    );
  });
});

describe('sanitizeAssistantText, leaked tool calls', () => {
  it('drops a tool call written out as text', () => {
    expect(
      sanitizeAssistantText(
        'Updating the colours now. call:edit_file{newText:<ctrl46><h1>Hi</h1><ctrl46>,oldText:<ctrl46>x}',
      ),
    ).toBe('Updating the colours now.');
  });
});

describe('sanitizeAssistantText, em dashes', () => {
  it('turns an em dash into a comma', () => {
    expect(sanitizeAssistantText('Done \u2014 take a look')).toBe('Done, take a look');
  });
});

/** What the owner sees of a streamed reply. */
function stream(deltas: string[]): string {
  const guard = createTextGuard();
  return deltas.map((delta) => guard.push(delta)).join('') + guard.flush();
}

describe('leaked tool calls and code (GLM, Qwen)', () => {
  const leak =
    'Updated the footer.</arg_key><arg_value>src/Layout.tsx</arg_value><arg_key>reason</arg_key><arg_value>The footer example email still referenced the old site name.</arg_value></tool_call>';

  it('cuts a reply at the first leaked tool-call marker', () => {
    expect(sanitizeAssistantText(leak)).toBe('Updated the footer.');
    expect(sanitizeAssistantText('Done! <tool_call>edit_files<arg_key>path</arg_key>')).toBe(
      'Done!',
    );
  });

  it('drops code blocks from a reply', () => {
    expect(
      sanitizeAssistantText(
        'I added it:\n```tsx\nexport default function Hero() {}\n```\nTake a look!',
      ),
    ).toBe('I added it:\n\nTake a look!');
  });

  it('never shows a leaked call while streaming, even when a marker is split across deltas', () => {
    expect(stream(['Updated the footer.</ar', 'g_key><arg_value>src/Layout.tsx</arg_value>'])).toBe(
      'Updated the footer.',
    );
  });

  it('streams code-free text, including words that only look like a marker start', () => {
    expect(
      stream(['Here ', 'it is:\n``', '`tsx\nconst x = 1;\n`', '``\nAll ', 'set <3 call: me']),
    ).toBe('Here it is:\n\nAll set <3 call: me');
  });
});

describe('the text a pass returns is the text the owner saw (golden runs, 2026-10-23)', () => {
  it('a summary written as a tool call counts as no reply, so the fallback is written', () => {
    expect(shownText('<tool_call>update_plan<arg_key>items</arg_key></tool_call>')).toBe('');
    expect(shownText("It's ready.\n**Shop:** 20 candles")).toBe(
      "It's ready.\n**Shop:** 20 candles",
    );
  });
});
