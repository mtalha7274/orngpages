import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { EnvErrorScreen } from './EnvErrorScreen';

describe('EnvErrorScreen', () => {
  it('shows the validation message', () => {
    render(<EnvErrorScreen message="✖ ROOT_DOMAIN is missing" />);

    expect(screen.getByRole('heading', { name: /invalid environment/i })).toBeInTheDocument();
    expect(screen.getByText('✖ ROOT_DOMAIN is missing')).toBeInTheDocument();
  });
});
