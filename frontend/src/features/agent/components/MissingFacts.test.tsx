import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { factMessage, MissingFactChips, useMissingFacts } from './MissingFacts';

// BUILDER-QUALITY-PLAN BQ5.3.
describe('missing fact chips', () => {
  it('asks for the fact a chip names', async () => {
    const onAsk = vi.fn<(fact: string) => void>();
    render(
      <MissingFactChips facts={['phone', 'hours']} onAsk={onAsk} onDismiss={vi.fn<() => void>()} />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Add opening hours' }));
    expect(onAsk).toHaveBeenCalledWith('hours');
    expect(factMessage('phone', ' 0113 496 0000 ')).toBe(
      'Our phone number is 0113 496 0000. Please add it to the site.',
    );
  });

  it('hides a fact once asked, and "Not now" until another fact goes missing', () => {
    localStorage.clear();
    const { result, rerender } = renderHook(({ missing }) => useMissingFacts('p1', missing), {
      initialProps: { missing: ['phone', 'hours'] as ('phone' | 'hours' | 'address')[] },
    });
    act(() => result.current.markAsked('phone'));
    expect(result.current.facts).toEqual(['hours']);
    act(() => result.current.dismiss());
    expect(result.current.facts).toEqual([]);
    rerender({ missing: ['phone', 'hours', 'address'] });
    expect(result.current.facts).toEqual(['hours', 'address']);
  });
});
