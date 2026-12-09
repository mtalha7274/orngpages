import { describe, expect, it } from 'vitest';
import { extractForms } from './render-code-site';

/** CN5.3: one field as `LeadFormFields` renders it with labels as placeholders. */
const field = (name: string, label: string, type: string) =>
  `<div class="field"><label class="sr-only" for="f-contact-${name}">${label}</label>` +
  (type === 'textarea'
    ? `<textarea class="input bg-white border-0" id="f-contact-${name}" name="${name}" placeholder="${label}" required="" data-field-label="${label}" data-field-type="textarea" data-field-required=""></textarea>`
    : `<input class="input bg-white border-0" id="f-contact-${name}" name="${name}" type="${type}" placeholder="${label}" required="" data-field-label="${label}" data-field-type="${type}" data-field-required=""/>`) +
  '</div>';

// CLONE-IMPORT-PLAN LF2.3, LF4.4: publishing reads each form's fields back from the markup (as `LeadFormFields`
// renders it; its own test checks the attributes).
describe('extractForms', () => {
  it('reads a form of any shape, in order, a choice group once', () => {
    const html =
      '<form method="post" action="/_forms/contact" class="contact-form stack" data-contact-form="" data-success-message="Thanks &amp; bye">' +
      '<input type="hidden" name="formKey" value="quote"/><input type="hidden" name="_t" value=""/>' +
      '<div class="hp" aria-hidden="true"><input id="f-company" name="company" type="text"/></div>' +
      '<input class="input" name="name" type="text" required="" data-field-label="Name" data-field-type="text" data-field-required=""/>' +
      '<input type="checkbox" name="extras" value="Filter" data-field-label="Extras &quot;&amp; more&quot;" data-field-type="checkboxes" data-field-required=""/>' +
      '<input type="checkbox" name="extras" value="Salt" data-field-label="Extras &quot;&amp; more&quot;" data-field-type="checkboxes" data-field-required=""/>' +
      '<select class="input" name="service" data-field-label="Service" data-field-type="select"><option value="">Choose one</option></select>' +
      '<button type="submit">Send</button></form>';
    const [form] = extractForms([html]);
    expect(form).toMatchObject({
      formKey: 'quote',
      phone: 'hidden',
      message: 'optional',
      successMessage: 'Thanks & bye',
    });
    expect(form?.fields).toEqual([
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'extras', label: 'Extras "& more"', type: 'checkboxes', required: true },
      { name: 'service', label: 'Service', type: 'select', required: false },
    ]);
  });

  // CLONE-IMPORT-PLAN CN5.3: a form with its own look (columns, labels as placeholders, the site's classes) reads the same.
  it('reads a form in columns with labels as placeholders', () => {
    const html =
      '<form method="post" action="/_forms/contact" class="contact-form stack mx-auto max-w-5xl" data-contact-form="" data-success-message="Thanks!">' +
      '<input type="hidden" name="formKey" value="contact"/><input type="hidden" name="_t" value=""/>' +
      '<div class="hp" aria-hidden="true"><input id="f-company" name="company" type="text"/></div>' +
      '<div class="field-columns cols-2"><div class="field-column">' +
      field('name', 'Your Name *', 'text') +
      field('email', 'Your Email *', 'email') +
      field('phone', 'Your Phone *', 'tel') +
      '</div><div class="field-column">' +
      field('message', 'Your Message *', 'textarea').replace(
        'class="field"',
        'class="field field-grow"',
      ) +
      '</div></div><button type="submit" class="btn btn-lg mx-auto w-auto uppercase">Send message</button></form>';
    const [form] = extractForms([html]);
    expect(form).toMatchObject({ formKey: 'contact', phone: 'required', message: 'required' });
    expect(form?.fields?.map((entry) => [entry.name, entry.label, entry.type])).toEqual([
      ['name', 'Your Name *', 'text'],
      ['email', 'Your Email *', 'email'],
      ['phone', 'Your Phone *', 'tel'],
      ['message', 'Your Message *', 'textarea'],
    ]);
  });

  it('leaves `fields` out for a form published before LF2', () => {
    const html =
      '<form data-contact-form=""><input type="hidden" name="formKey" value="contact"/>' +
      '<input name="phone" type="tel" required=""/><textarea name="message"></textarea></form>';
    expect(extractForms([html])).toEqual([
      {
        formKey: 'contact',
        phone: 'required',
        message: 'optional',
        successMessage: "Thanks! We'll be in touch soon.",
      },
    ]);
  });
});
