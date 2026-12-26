import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { QuestionDock } from './QuestionDock';

function renderDock() {
  const onAnswer = vi.fn<(optionId: string | null, text: string) => void>();
  render(
    <>
      <div contentEditable suppressContentEditableWarning data-testid="page-text">
        Text on the page
      </div>
      <dialog open aria-label="Share">
        <button type="button">Copy link</button>
      </dialog>
      <QuestionDock
        questions={[
          {
            question: 'What is it for?',
            options: [
              { id: 'a', label: 'Bookings' },
              { id: 'b', label: 'A shop' },
            ],
            allowFreeText: true,
            multiSelect: false,
            planner: true,
          },
        ]}
        onAnswer={onAnswer}
        onDismiss={vi.fn<() => void>()}
      />
    </>,
  );
  return onAnswer;
}

const used = (event: KeyboardEvent) => event.preventDefault();

describe('QuestionDock keys', () => {
  it('picks an answer with its number, and skips with Escape from the questions', () => {
    const onAnswer = renderDock();
    fireEvent.keyDown(document.body, { key: '2' });
    expect(onAnswer).toHaveBeenLastCalledWith('b', 'A shop', ['A shop']);
    fireEvent.keyDown(screen.getByRole('button', { name: /Bookings/ }), { key: 'Escape' });
    expect(onAnswer).toHaveBeenLastCalledWith(null, 'Skip the questions and decide for me.', []);
  });

  it('leaves keys meant for something else alone', () => {
    const onAnswer = renderDock();
    // A browser shortcut, and a key held down.
    fireEvent.keyDown(document.body, { key: '1', metaKey: true });
    fireEvent.keyDown(document.body, { key: '1', ctrlKey: true });
    fireEvent.keyDown(document.body, { key: '1', repeat: true });
    // Typing on the page.
    fireEvent.keyDown(screen.getByTestId('page-text'), { key: '1' });
    // In an open dialog, and closing one.
    fireEvent.keyDown(screen.getByRole('button', { name: 'Copy link' }), { key: '1' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Copy link' }), { key: 'Escape' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    // Already used by something else.
    document.addEventListener('keydown', used, true);
    fireEvent.keyDown(document.body, { key: '1' });
    document.removeEventListener('keydown', used, true);
    expect(onAnswer).not.toHaveBeenCalled();
  });
});
