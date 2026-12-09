import { describe, expect, it } from 'vitest';
import { validateStructure } from './structural-rules';

const BASE_PAGE = [
  { id: 'navbar-1', type: 'navbar' as const },
  { id: 'hero-1', type: 'hero' as const },
  { id: 'footer-1', type: 'footer' as const },
];

describe('validateStructure', () => {
  it('accepts a well-formed page', () => {
    expect(validateStructure(BASE_PAGE)).toEqual([]);
  });

  it('rejects removing the only navbar', () => {
    const withoutNavbar = BASE_PAGE.filter((s) => s.type !== 'navbar');
    const violations = validateStructure(withoutNavbar);
    expect(violations.some((v) => v.code === 'MIN_COUNT')).toBe(true);
  });

  it('rejects a second hero', () => {
    const withTwoHeroes = [...BASE_PAGE, { id: 'hero-2', type: 'hero' as const }];
    const violations = validateStructure(withTwoHeroes);
    expect(violations.some((v) => v.code === 'MAX_COUNT')).toBe(true);
  });

  it('rejects the footer coming before another section', () => {
    const footerFirst = [BASE_PAGE[2]!, BASE_PAGE[0]!, BASE_PAGE[1]!];
    const violations = validateStructure(footerFirst);
    expect(violations.some((v) => v.code === 'BAD_POSITION')).toBe(true);
  });

  it('rejects navbar appearing before announcement-bar', () => {
    const wrongOrder = [
      { id: 'navbar-1', type: 'navbar' as const },
      { id: 'announcement-1', type: 'announcement-bar' as const },
      ...BASE_PAGE.slice(1),
    ];
    const violations = validateStructure(wrongOrder);
    expect(violations.some((v) => v.code === 'BAD_ORDER')).toBe(true);
  });
});
