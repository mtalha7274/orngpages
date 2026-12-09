import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { setViewportWidth } from '@/test/viewport';
import { ResponsiveDialog } from './ResponsiveDialog';

function renderDialog() {
  render(
    <ResponsiveDialog
      open
      onOpenChange={() => undefined}
      title="Publish your site"
      description="It goes live right away."
    >
      Body
    </ResponsiveDialog>,
  );
}

describe('ResponsiveDialog', () => {
  it('renders a centered dialog on wide screens', () => {
    setViewportWidth(1024);
    renderDialog();

    expect(screen.getByRole('dialog', { name: 'Publish your site' })).toHaveAttribute(
      'data-slot',
      'dialog-content',
    );
  });

  it('renders a bottom drawer on phones', () => {
    setViewportWidth(390);
    renderDialog();

    expect(screen.getByRole('dialog', { name: 'Publish your site' })).toHaveAttribute(
      'data-slot',
      'drawer-content',
    );
  });
});
