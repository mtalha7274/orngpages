import { describe, expect, it } from 'vitest';
import { iconModule, importedIcons, lucideIcons } from './icons';

const site = (code: string) => new Map([['src/pages/Home.tsx', code]]);

describe('lucide icons in site code (BQ3.4)', () => {
  it('knows the whole set, aliases included', () => {
    expect(lucideIcons().size).toBeGreaterThan(1_500);
    expect(lucideIcons().get('Home')).toBe(lucideIcons().get('House'));
  });

  it('bundles only the icons the site imports, types left out', () => {
    const files = site(
      "import { Droplets, Wrench as Tool, type LucideIcon } from 'lucide-react';\nimport type { LucideProps } from 'lucide-react';",
    );
    expect([...importedIcons(files).names]).toEqual(['Droplets', 'Wrench']);
    const { contents, errors } = iconModule(files);
    expect(errors).toEqual([]);
    expect(contents.split('\n')).toHaveLength(2);
    expect(contents).toMatch(/export \{ default as Droplets \} from ".*icons\/droplets\.mjs";/);
  });

  it('names close icons for a wrong one, and refuses the whole set', () => {
    expect(iconModule(site("import { Droplet, Scisors } from 'lucide-react';")).errors).toEqual([
      expect.stringMatching(/"Scisors" isn't a lucide icon\. Close ones: Scissors/),
    ]);
    expect(iconModule(site("import * as Icons from 'lucide-react';")).errors[0]).toMatch(/by name/);
  });
});
