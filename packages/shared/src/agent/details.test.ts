import { describe, expect, it } from 'vitest';
import { checkDetails, type DetailField, dockedDetails } from './details';

describe('a details form answered in the question dock (PROTOTYPE-QUALITY-PLAN PQ1.9)', () => {
  const fields: DetailField[] = [
    { key: 'phone', type: 'phone', label: 'Phone / WhatsApp number', required: false },
    { key: 'email', type: 'email', label: 'Email address', required: false },
    { key: 'address', type: 'address', label: 'Pickup point', required: false },
    { key: 'bankDetails', type: 'text', label: 'Bank details', required: false },
  ];

  it('keeps the type of an answer that passes, sends the rest as text, and leaves out skipped fields', () => {
    // The Lahore Bakery's answers: an email typed into the phone question, an address as one line.
    const docked = dockedDetails(fields, [
      "Here's my email, contact@cakebakery.com",
      'contact@cakebakery.com',
      'xyz, 123',
      null,
    ]);
    expect(docked.values).toEqual({
      phone: "Here's my email, contact@cakebakery.com",
      email: 'contact@cakebakery.com',
      address: 'xyz, 123',
    });
    expect(docked.fields.map((field) => field.type)).toEqual(['text', 'email', 'text', 'text']);
    expect(checkDetails(docked.fields, docked.values).problems).toEqual({});
  });
});
