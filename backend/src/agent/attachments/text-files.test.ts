import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { prepareTextFiles, toMeta, uniqueInChat } from './text-files';

const upload = (
  id: string,
  name: string,
  text: string,
  mediaType = 'application/octet-stream',
) => ({
  id,
  name,
  mediaType,
  text,
});

function refusal(run: () => unknown): string {
  let caught: unknown = null;
  try {
    run();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(BadRequestException);
  return ((caught as BadRequestException).getResponse() as { message: string }).message;
}

describe('prepareTextFiles (FA3.3)', () => {
  it('normalises the text and sets the kind and media type from the extension', () => {
    const [file] = prepareTextFiles([
      upload('f1', 'menu.MD', '\uFEFF# Menu  \r\nTacos \u202E$5\r\n'),
    ]);
    expect(file).toEqual({
      id: 'f1',
      name: 'menu.MD',
      mediaType: 'text/markdown',
      kind: 'markdown',
      chars: 16,
      lines: 3,
      outlined: false,
      text: '# Menu\nTacos $5\n',
    });
  });

  it('refuses a file type the chat does not take', () => {
    expect(refusal(() => prepareTextFiles([upload('f1', 'brief.pdf', 'x')]))).toBe(
      "brief.pdf isn't a file the chat takes: use .txt, .md, .csv or .json.",
    );
  });

  it('refuses NUL and lone surrogates', () => {
    expect(refusal(() => prepareTextFiles([upload('f1', 'a.txt', 'a\u0000b')]))).toBe(
      "a.txt isn't a text file.",
    );
    expect(refusal(() => prepareTextFiles([upload('f1', 'a.txt', 'a\uD800b')]))).toBe(
      "a.txt isn't a text file.",
    );
    expect(refusal(() => prepareTextFiles([upload('f1', 'a.txt', 'a\uDC00')]))).toBe(
      "a.txt isn't a text file.",
    );
    // A real pair (an emoji) is fine.
    expect(prepareTextFiles([upload('f1', 'a.txt', 'pool 🏊')])[0]?.text).toBe('pool 🏊');
  });

  it('refuses a file that is empty once normalised', () => {
    expect(refusal(() => prepareTextFiles([upload('f1', 'a.txt', ' \u202E \r\n\t')]))).toBe(
      'a.txt is empty.',
    );
  });

  it('refuses repeated ids and too many files', () => {
    expect(
      refusal(() => prepareTextFiles([upload('f1', 'a.txt', 'a'), upload('f1', 'b.txt', 'b')])),
    ).toBe('Each file needs its own id.');
    expect(
      refusal(() =>
        prepareTextFiles(['f1', 'f2', 'f3', 'f4'].map((id) => upload(id, `${id}.txt`, 'x'))),
      ),
    ).toBe('Up to 3 files per message.');
  });

  it('enforces the per-file and per-message limits (FA0.4)', () => {
    expect(refusal(() => prepareTextFiles([upload('f1', 'a.txt', 'a'.repeat(200_001))]))).toBe(
      'a.txt is too long: over 200,000 characters.',
    );
    const big = 'a'.repeat(150_001);
    expect(
      refusal(() => prepareTextFiles([upload('f1', 'a.txt', big), upload('f2', 'b.txt', big)])),
    ).toBe('These files are too long together: 300,000 characters at most.');
  });

  it('marks every file outlined when together they are over the inline budget (FA5.1)', () => {
    const small = prepareTextFiles([upload('f1', 'a.txt', 'a'.repeat(12_000))]);
    expect(small.map((file) => file.outlined)).toEqual([false]);
    const large = prepareTextFiles([
      upload('f1', 'a.txt', 'a'.repeat(12_000)),
      upload('f2', 'b.csv', 'b'.repeat(12_004)),
    ]);
    expect(large.map((file) => file.outlined)).toEqual([true, true]);
  });

  it('keeps no text in the metadata', () => {
    const [file] = prepareTextFiles([upload('f1', 'a.json', '{"a":1}')]);
    expect(toMeta(file!)).toEqual({
      id: 'f1',
      name: 'a.json',
      mediaType: 'application/json',
      chars: 7,
      lines: 1,
      outlined: false,
    });
  });
});

describe('uniqueInChat', () => {
  it('keeps new ids and moves reused ones to the next free f<n>', () => {
    const files = prepareTextFiles([
      upload('f1', 'a.txt', 'a'),
      upload('f2', 'b.txt', 'b'),
      upload('f3', 'c.txt', 'c'),
    ]);
    const ids = uniqueInChat(files, new Set(['f1', 'f3', 'f4'])).map((file) => file.id);
    expect(ids).toEqual(['f5', 'f2', 'f6']);
  });

  it('changes nothing in a new chat', () => {
    const files = prepareTextFiles([upload('f1', 'a.txt', 'a')]);
    expect(uniqueInChat(files, new Set())).toEqual(files);
  });
});
