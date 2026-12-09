import { render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { KitContext, type KitContextValue } from './context';
import { LeadForm } from './index';

const value: KitContextValue = {
  mode: 'static',
  path: '/',
  manifest: { name: 'Agency', pages: [] } as unknown as KitContextValue['manifest'],
  year: 2026,
  formEndpoint: '/_forms/contact',
};

const site = (children: ReactNode) => render(<KitContext value={value}>{children}</KitContext>);

/** The agency shape: three short fields on the left, the message on the right, labels inside the boxes. */
const AGENCY = (
  <LeadForm
    formKey="contact"
    submitLabel="Send message"
    labels="placeholder"
    columns={2}
    fields={[
      { name: 'name', label: 'Your Name *', required: true },
      { name: 'email', label: 'Your Email *', type: 'email', required: true },
      { name: 'phone', label: 'Your Phone *', type: 'tel', required: true },
      { name: 'message', label: 'Your Message *', type: 'textarea', required: true },
    ]}
    className="mx-auto max-w-5xl"
    inputClassName="bg-white border-0 rounded"
    buttonClassName="w-auto uppercase"
  />
);

describe('LeadForm look (CLONE-IMPORT-PLAN CN5.3)', () => {
  it('keeps the classic markup when no look is given', () => {
    const { container } = site(<LeadForm formKey="contact" />);
    const form = container.querySelector('form')!;
    expect(form.className).toBe('contact-form stack');
    expect(form.querySelector('.field-row')).not.toBeNull();
    expect(form.querySelector('.field-columns, .field-grid, .sr-only')).toBeNull();
    expect(screen.getByLabelText('Name')).toHaveClass('input', { exact: true });
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('placeholder');
    expect(screen.getByRole('button', { name: 'Send message' })).toHaveClass('btn btn-lg', {
      exact: true,
    });
  });

  it('puts labels in the boxes and keeps them for screen readers', () => {
    site(AGENCY);
    const name = screen.getByLabelText(/Your Name/);
    expect(name).toHaveAttribute('placeholder', 'Your Name *');
    expect(name).toHaveAttribute('name', 'name');
    expect(name).toHaveAttribute('data-field-label', 'Your Name *');
    expect(document.querySelector(`label[for="${name.id}"]`)).toHaveClass('sr-only', {
      exact: true,
    });
    expect(screen.getByLabelText(/Your Message/)).toHaveAttribute('placeholder', 'Your Message *');
  });

  it('hides labels without a placeholder when asked', () => {
    site(<LeadForm formKey="contact" labels="hidden" />);
    const name = screen.getByLabelText('Name');
    expect(name).not.toHaveAttribute('placeholder');
    expect(document.querySelector(`label[for="${name.id}"]`)).toHaveClass('sr-only');
    // The usual four become fields, so the look reaches every part; the form still asks the same.
    expect(screen.getByLabelText(/Phone/)).toHaveAttribute('data-field-type', 'tel');
    expect(screen.getByLabelText('How can we help?')).toBeRequired();
  });

  it('stacks fields in two columns, the message box beside the short fields', () => {
    const { container } = site(AGENCY);
    const columns = container.querySelector('.field-columns.cols-2')!;
    const stacks = [...columns.querySelectorAll(':scope > .field-column')];
    expect(
      stacks.map((stack) =>
        [...stack.querySelectorAll('[name]')].map((el) => el.getAttribute('name')),
      ),
    ).toEqual([['name', 'email', 'phone'], ['message']]);
    expect(stacks[1]!.querySelector('.field')).toHaveClass('field-grow');
  });

  it('places fields by their column, and keeps the spam fields', () => {
    const { container } = site(
      <LeadForm
        formKey="quote"
        columns={2}
        fields={[
          { name: 'name', label: 'Name', column: 2 },
          'email',
          { name: 'notes', label: 'Notes', type: 'textarea', column: 1 },
        ]}
      />,
    );
    const stacks = [...container.querySelectorAll('.field-column')];
    expect(
      stacks.map((stack) =>
        [...stack.querySelectorAll('[name]')].map((el) => el.getAttribute('name')),
      ),
    ).toEqual([['email', 'notes'], ['name']]);
    expect(container.querySelector('input[name="_t"]')).not.toBeNull();
    expect(container.querySelector('.hp input[name="company"]')).not.toBeNull();
  });

  it("adds the site's classes to the form, inputs and button", () => {
    const { container } = site(AGENCY);
    expect(container.querySelector('form')).toHaveClass('contact-form stack mx-auto max-w-5xl');
    expect(screen.getByLabelText(/Your Email/)).toHaveClass('input bg-white border-0 rounded');
    expect(screen.getByLabelText(/Your Message/)).toHaveClass('input bg-white');
    expect(screen.getByRole('button', { name: 'Send message' })).toHaveClass(
      'btn btn-lg w-auto uppercase',
    );
  });
});
