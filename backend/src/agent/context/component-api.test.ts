import { describe, expect, it } from 'vitest';
import { APP_SCREEN_FILES } from '../../code/blocks/app-screens';
import { componentApi } from './context-builder';

describe('componentApi (EN20 screen pieces in the build prompt)', () => {
  it('names each screen piece with its props, at a fraction of its size', () => {
    let api = 0;
    let full = 0;
    for (const [path, source] of Object.entries(APP_SCREEN_FILES)) {
      const shown = componentApi(source);
      expect(`${path}: ${shown}`).toMatch(/export default function \w+/);
      expect(shown).not.toContain('return (');
      api += shown.length;
      full += source.length;
    }
    expect(api).toBeLessThan(full / 3);
  });
});
