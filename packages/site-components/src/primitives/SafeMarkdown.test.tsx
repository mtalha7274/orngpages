import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SafeMarkdown } from './SafeMarkdown';

describe('SafeMarkdown', () => {
  it('renders bold, italic, links, lists and line breaks as elements', () => {
    const { container } = render(
      <SafeMarkdown
        source={
          '**Licensed** and _insured_\nsince 2012\n\n- Weekly visits\n- [Reviews](https://yelp.com/x)\n\n1. Call\n2. Relax'
        }
      />,
    );
    expect(container.querySelector('strong')).toHaveTextContent('Licensed');
    expect(container.querySelector('em')).toHaveTextContent('insured');
    expect(container.querySelector('p br')).not.toBeNull();
    expect(container.querySelectorAll('ul li')).toHaveLength(2);
    expect(container.querySelectorAll('ol li')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Reviews' })).toHaveAttribute(
      'rel',
      'noopener nofollow',
    );
  });

  it('never renders HTML or unsafe links', () => {
    const { container } = render(
      <SafeMarkdown
        source={
          '<img src=x onerror=alert(1)>Hello <script>alert(1)</script>[click](javascript:alert(1))'
        }
      />,
    );
    expect(container.querySelector('img, script')).toBeNull();
    expect(container.querySelector('a')).toBeNull();
    expect(container).toHaveTextContent('Hello alert(1)click');
  });
});
