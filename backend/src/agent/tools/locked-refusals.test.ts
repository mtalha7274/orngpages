import { describe, expect, it } from 'vitest';
import { droppedLockedMessage, lockedMessage } from '../../code/code-locks';
import { codeLockedCard, lockedRefusalPath } from './locked-refusals';

describe('lockedRefusalPath (CE1.13.5)', () => {
  it('reads the path from both lock refusals', () => {
    expect(lockedRefusalPath(lockedMessage('src/sections/Hero.tsx')[0])).toBe(
      'src/sections/Hero.tsx',
    );
    expect(lockedRefusalPath(`Edit 2: ${droppedLockedMessage('theme.json')[0]}`)).toBe(
      'theme.json',
    );
    expect(lockedRefusalPath('Text not found in src/App.tsx')).toBeNull();
  });
});

describe('codeLockedCard (CE1.13.5)', () => {
  it('names the lock that holds each path, deduped, folders by name', () => {
    const card = codeLockedCard(
      ['src/sections/Hero.tsx', 'src/ui/Button.tsx', 'src/ui/Card.tsx', 'src/sections/Hero.tsx'],
      ['src/sections/Hero.tsx', 'src/', 'src/ui/'],
    );
    expect(card).toEqual({ kind: 'code_locked', paths: ['src/sections/Hero.tsx', 'src/ui/'] });
  });

  it('leaves out paths unlocked since, and caps the list', () => {
    expect(codeLockedCard(['src/App.tsx'], [])).toBeNull();
    const card = codeLockedCard(
      ['a.tsx', 'b.tsx', 'c.tsx', 'd.tsx'],
      ['a.tsx', 'b.tsx', 'c.tsx', 'd.tsx'],
    );
    expect(card?.paths).toEqual(['a.tsx', 'b.tsx', 'c.tsx']);
  });
});
