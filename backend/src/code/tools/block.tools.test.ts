import { describe, expect, it } from 'vitest';
import { blockTexts, fillBlockPhotos, replaceBlockText } from './block.tools';

const source = `const photos = [
  { src: '{{photo.0}}', alt: '{{alt.0}}', caption: 'In the making' },
  { src: '{{photo.wide.1}}', alt: '{{alt.1}}', caption: 'The details' },
];

export default function Gallery() {
  return (
    <section className="py-20">
      <h2 className="text-4xl">A look inside</h2>
      <p className="text-muted-foreground">نمونه‌ای از کار ما</p>
    </section>
  );
}`;

describe('add_block finished content (BQ11.3)', () => {
  it('lists copy from JSX and data, in any language, not class names or photo tokens', () => {
    expect(blockTexts(source)).toEqual([
      'A look inside',
      'نمونه‌ای از کار ما',
      'In the making',
      'The details',
    ]);
  });

  it('swaps data strings and JSX text, escaping what would break the code', () => {
    const one = replaceBlockText(source, 'In the making', "Pool's clean $& ready")!;
    expect(one).toContain(`caption: 'Pool\\'s clean $& ready'`);
    const two = replaceBlockText(one, 'A look inside', 'Before {and} after')!;
    expect(two).toContain('<h2 className="text-4xl">{"Before {and} after"}</h2>');
    expect(replaceBlockText(source, 'Not in the block', 'x')).toBeNull();
  });

  it('fills photo spots in order and leaves the rest', () => {
    const filled = fillBlockPhotos(source, [
      { url: 'https://images.pexels.com/1.jpg', alt: 'A "clean" pool' },
    ]);
    expect(filled).toContain("src: 'https://images.pexels.com/1.jpg', alt: 'A clean pool'");
    expect(filled).toContain('{{photo.wide.1}}');
  });
});
