import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AgentAvatar } from './AgentAvatar';

describe('AgentAvatar', () => {
  it.each([
    ['idle', 'AI'],
    ['thinking', 'The AI is thinking'],
    ['typing', 'The AI is typing'],
  ] as const)('announces the %s state', (state, label) => {
    render(<AgentAvatar state={state} />);
    expect(screen.getByRole('img', { name: label })).toBeInTheDocument();
  });
});
