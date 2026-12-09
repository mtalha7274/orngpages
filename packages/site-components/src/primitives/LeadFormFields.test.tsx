import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LeadFormFields, type LeadFormFieldsProps } from './LeadFormFields';

const base: LeadFormFieldsProps = {
  idPrefix: 'f-test',
  formKey: 'contact',
  phone: 'optional',
  message: 'required',
  submitLabel: 'Send message',
  successMessage: 'Thanks!',
  preview: false,
  formEndpoint: '/_forms/contact',
};

describe('LeadFormFields', () => {
  it('keeps the usual message box when no label is given', () => {
    render(<LeadFormFields {...base} />);
    const box = screen.getByLabelText('How can we help?');
    expect(box).not.toHaveAttribute('placeholder');
    expect(box).toBeRequired();
  });

  // fix/store-intent: an order request form says what to write, and still posts as a lead.
  it('an order request form names what to write in the message box', () => {
    const { container } = render(
      <LeadFormFields
        {...base}
        formKey="order"
        submitLabel="Send order request"
        messageLabel="Your order"
        messagePlaceholder="Which cake, size, pickup date and any note"
      />,
    );
    const box = screen.getByLabelText('Your order');
    expect(box).toHaveAttribute('name', 'message');
    expect(box).toHaveAttribute('placeholder', 'Which cake, size, pickup date and any note');
    expect(container.querySelector('input[name="formKey"]')).toHaveValue('order');
    expect(screen.getByRole('button', { name: 'Send order request' })).toBeInTheDocument();
  });

  // CLONE-IMPORT-PLAN LF2.1, LF2.3, LF4.3.
  it('renders its own fields with what publishing reads, and a plain form for an own address', () => {
    const { container } = render(
      <LeadFormFields
        {...base}
        native
        formEndpoint="https://formspree.io/f/abc"
        turnstileSiteKey="key"
        fields={[
          { name: 'company', label: 'Company', type: 'text', required: true, width: 'half' },
          {
            name: 'extras',
            label: 'Extras',
            type: 'checkboxes',
            required: false,
            options: ['Filter', 'Salt'],
            width: 'full',
          },
        ]}
      />,
    );
    const company = screen.getByLabelText(/Company/);
    expect(company).toHaveAttribute('name', 'company_name');
    expect(company).toHaveAttribute('data-field-label', 'Company');
    expect(company).toHaveAttribute('data-field-required', '');
    expect(container.querySelectorAll('input[name="extras"]')).toHaveLength(2);
    expect(container.querySelector('form')).toHaveAttribute('data-native', '');
    expect(container.querySelector('input[name="_t"], .hp, .cf-turnstile')).toBeNull();
  });
});
