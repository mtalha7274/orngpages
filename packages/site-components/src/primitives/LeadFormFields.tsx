function OptionalMark() {
  return <span className="optional"> (optional)</span>;
}

export type LeadFieldMode = 'required' | 'optional' | 'hidden';

/** CLONE-IMPORT-PLAN LF2.1: the kinds of field a lead form can show (mirrors `LEAD_FIELD_TYPES` in `@repo/shared`). */
export type LeadFieldType =
  | 'text'
  | 'email'
  | 'tel'
  | 'textarea'
  | 'number'
  | 'date'
  | 'time'
  | 'url'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'checkboxes';

/** One field of a lead form, normalised (the kit turns its shorthands into these). */
export interface LeadFieldSpec {
  name: string;
  label: string;
  type: LeadFieldType;
  required: boolean;
  options?: readonly string[];
  placeholder?: string;
  width: 'full' | 'half';
  /** CN5.3: the column (1-based) the field stacks in when the form has `columns`. */
  column?: number;
}

/** CLONE-IMPORT-PLAN CN5.3: where labels show. `placeholder` and `hidden` keep a visually hidden label for screen
 * readers; `placeholder` also puts the label in the empty box. */
export type LeadLabelStyle = 'above' | 'placeholder' | 'hidden';

/** CN5.3: how a site's form looks: labels, columns, and its own classes (Tailwind on newer sites) for each part. */
export interface LeadFormLook {
  labels?: LeadLabelStyle;
  /** Fields stack in this many columns side by side (one column on a phone). */
  columns?: number;
  className?: string;
  fieldClassName?: string;
  inputClassName?: string;
  labelClassName?: string;
  buttonClassName?: string;
}

const NO_LOOK: LeadFormLook = {};

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(' ');

export interface LeadFormStep {
  title?: string;
  fields: LeadFieldSpec[];
}

/** Keys the form posts for itself (mirrors `LEAD_RESERVED_KEYS` in `@repo/shared/contacts`): a field never uses one. */
const RESERVED = new Set([
  'formKey',
  'company',
  '_t',
  '_return',
  '_base',
  'cf-turnstile-response',
  'fields',
]);

/** `company` (the honeypot's name) becomes `company_name`; the others get `_field`. */
export function safeFieldName(name: string): string {
  if (!RESERVED.has(name)) {
    return name;
  }
  return name === 'company' ? 'company_name' : `${name}_field`;
}

const AUTOCOMPLETE: Partial<Record<string, string>> = {
  name: 'name',
  email: 'email',
  phone: 'tel',
};

const MAX_LENGTH: Partial<Record<LeadFieldType, number>> = {
  text: 300,
  email: 254,
  tel: 30,
  url: 500,
  textarea: 5000,
};

/** LF2.3: what publishing reads back from each input (`extractForms`), so the server knows the form's fields. */
function fieldData(field: LeadFieldSpec) {
  return {
    'data-field-label': field.label,
    'data-field-type': field.type,
    'data-field-required': field.required ? '' : undefined,
  };
}

function FieldLabel({
  field,
  htmlFor,
  look,
}: {
  field: LeadFieldSpec;
  htmlFor?: string;
  look: LeadFormLook;
}) {
  const text = (
    <>
      {field.label}
      {!field.required && <OptionalMark />}
    </>
  );
  // CN5.3: a choice group has no box to hold its title, so its legend always shows.
  const hidden = htmlFor !== undefined && (look.labels ?? 'above') !== 'above';
  const className = hidden ? 'sr-only' : join('label', look.labelClassName);
  return htmlFor ? (
    <label className={className} htmlFor={htmlFor}>
      {text}
    </label>
  ) : (
    <legend className={className}>{text}</legend>
  );
}

function LeadField({
  field,
  id,
  look,
  grow = false,
}: {
  field: LeadFieldSpec;
  id: string;
  look: LeadFormLook;
  /** CN5.3: a message box in a column stretches to the column's height. */
  grow?: boolean;
}) {
  const name = safeFieldName(field.name);
  const className = join(
    'field',
    field.width === 'half' && 'is-half',
    grow && 'field-grow',
    look.fieldClassName,
  );
  const inputClass = join('input', look.inputClassName);
  // CN5.3: with labels as placeholders, an empty box shows its label.
  const placeholder =
    field.placeholder ?? (look.labels === 'placeholder' ? field.label : undefined);
  const data = fieldData(field);
  const options = field.options ?? [];
  if (field.type === 'radio' || field.type === 'checkboxes') {
    return (
      <fieldset className={`${className} field-choices`}>
        <FieldLabel field={field} look={look} />
        {options.map((option) => (
          <label key={option} className="choice">
            <input
              type={field.type === 'radio' ? 'radio' : 'checkbox'}
              name={name}
              value={option}
              required={field.type === 'radio' && field.required}
              {...data}
            />
            <span>{option}</span>
          </label>
        ))}
      </fieldset>
    );
  }
  if (field.type === 'checkbox') {
    return (
      <div className={className}>
        <label className="choice">
          <input type="checkbox" name={name} value="Yes" required={field.required} {...data} />
          <span>{field.label}</span>
        </label>
      </div>
    );
  }
  return (
    <div className={className}>
      <FieldLabel field={field} htmlFor={id} look={look} />
      {field.type === 'textarea' ? (
        <textarea
          className={inputClass}
          id={id}
          name={name}
          rows={5}
          maxLength={MAX_LENGTH.textarea}
          placeholder={placeholder}
          required={field.required}
          {...data}
        />
      ) : field.type === 'select' ? (
        <select
          className={inputClass}
          id={id}
          name={name}
          required={field.required}
          defaultValue=""
          {...data}
        >
          <option value="" disabled={field.required}>
            {placeholder ?? 'Choose one'}
          </option>
          {options.map((option) => (
            <option key={option} value={option}>
              {option}
            </option>
          ))}
        </select>
      ) : (
        <input
          className={inputClass}
          id={id}
          name={name}
          type={field.type}
          autoComplete={AUTOCOMPLETE[field.name]}
          maxLength={MAX_LENGTH[field.type]}
          placeholder={placeholder}
          required={field.required}
          {...data}
        />
      )}
    </div>
  );
}

/** CN5.3: the column a field stacks in: its own, else a message box in the last and the rest in the first. */
function columnOf(field: LeadFieldSpec, columns: number): number {
  const column = field.column ?? (field.type === 'textarea' ? columns : 1);
  return Math.min(Math.max(Math.round(column), 1), columns);
}

function FieldGrid({
  fields,
  id,
  look,
}: {
  fields: LeadFieldSpec[];
  id: (name: string) => string;
  look: LeadFormLook;
}) {
  const columns = Math.min(Math.max(Math.round(look.columns ?? 1), 1), 3);
  if (columns > 1) {
    const stacks = Array.from({ length: columns }, (_, index) =>
      fields.filter((field) => columnOf(field, columns) === index + 1),
    ).filter((stack) => stack.length > 0);
    return (
      <div className={`field-columns cols-${stacks.length}`}>
        {stacks.map((stack) => (
          <div key={stack[0]!.name} className="field-column">
            {stack.map((field) => (
              <LeadField
                key={field.name}
                field={field}
                id={id(safeFieldName(field.name))}
                look={look}
                grow={field.type === 'textarea'}
              />
            ))}
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="field-grid">
      {fields.map((field) => (
        <LeadField key={field.name} field={field} id={id(safeFieldName(field.name))} look={look} />
      ))}
    </div>
  );
}

export interface LeadFormFieldsProps {
  idPrefix: string;
  formKey: string;
  phone: LeadFieldMode;
  message: Exclude<LeadFieldMode, 'hidden'>;
  /** The message box's label and hint: an order request form names what to write ("Your order"). */
  messageLabel?: string;
  messagePlaceholder?: string;
  submitLabel: string;
  successMessage: string;
  consentText?: string;
  preview: boolean;
  formEndpoint: string;
  turnstileSiteKey?: string;
  /** The preview's source stamp for `<LeadForm>` (code sites' edit mode). */
  sourceStamp?: string;
  /** CODE-EXPORT-PLAN CE4.3: extra hidden inputs (`_return`, `_base`) on an exported copy's forms. */
  hiddenFields?: Record<string, string>;
  /** CLONE-IMPORT-PLAN LF2.1: the form's own fields instead of name, email, phone and message. */
  fields?: LeadFieldSpec[];
  /** LF2.2: the fields in steps, with Back and Next (one long form without script). */
  steps?: LeadFormStep[];
  /** LF4.3: posts to the owner's own address as a plain form: no spam traps, Turnstile or script. */
  native?: boolean;
  /** CN5.3: labels, columns and classes for a form that matches the site's own (with `fields` or `steps`). */
  look?: LeadFormLook;
}

/** The lead form markup shared by the contact-form section and the code sites' `<LeadForm>`. The runtime
 * script (`enhanceContactForm`) finds it by `data-contact-form` and posts it to the form endpoint. */
export function LeadFormFields({
  idPrefix,
  formKey,
  phone,
  message,
  messageLabel = 'How can we help?',
  messagePlaceholder,
  submitLabel,
  successMessage,
  consentText,
  preview,
  formEndpoint,
  turnstileSiteKey,
  sourceStamp,
  hiddenFields,
  fields,
  steps,
  native = false,
  look = NO_LOOK,
}: LeadFormFieldsProps) {
  const id = (name: string) => `${idPrefix}-${name}`;
  const stepped = steps && steps.length > 1 ? steps : null;
  const own = fields ?? (steps?.length === 1 ? steps[0]!.fields : null);

  return (
    <form
      method="post"
      action={formEndpoint}
      className={join('contact-form stack', look.className)}
      data-contact-form=""
      data-native={native ? '' : undefined}
      data-success-message={successMessage}
      aria-describedby={preview ? id('preview-note') : undefined}
      data-orngpages-src={sourceStamp}
    >
      <input type="hidden" name="formKey" value={formKey} />
      {Object.entries(hiddenFields ?? {}).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {!native && (
        <>
          {/* Time trap: the runtime script fills in when the page loaded. */}
          <input type="hidden" name="_t" value="" />
          {/* Honeypot: hidden from people, tempting for bots. */}
          <div className="hp" aria-hidden="true">
            <label htmlFor={id('company')}>Company</label>
            <input id={id('company')} name="company" type="text" tabIndex={-1} autoComplete="off" />
          </div>
        </>
      )}
      {stepped ? (
        <>
          {stepped.map((step, index) => (
            <fieldset key={step.title ?? index} className="form-step stack" data-form-step="">
              {step.title && <legend className="form-step-title">{step.title}</legend>}
              <FieldGrid fields={step.fields} id={id} look={look} />
            </fieldset>
          ))}
        </>
      ) : own ? (
        <FieldGrid fields={own} id={id} look={look} />
      ) : (
        <>
          <div className="field-row">
            <div className="field">
              <label className="label" htmlFor={id('name')}>
                Name
              </label>
              <input
                className="input"
                id={id('name')}
                name="name"
                type="text"
                autoComplete="name"
                maxLength={100}
                required
                data-field-label="Name"
                data-field-type="text"
                data-field-required=""
              />
            </div>
            <div className="field">
              <label className="label" htmlFor={id('email')}>
                Email
                {phone === 'required' && <OptionalMark />}
              </label>
              <input
                className="input"
                id={id('email')}
                name="email"
                type="email"
                autoComplete="email"
                maxLength={254}
                required={phone !== 'required'}
                data-field-label="Email"
                data-field-type="email"
                data-field-required={phone !== 'required' ? '' : undefined}
              />
            </div>
          </div>
          {phone !== 'hidden' && (
            <div className="field">
              <label className="label" htmlFor={id('phone')}>
                Phone
                {phone === 'optional' && <OptionalMark />}
              </label>
              <input
                className="input"
                id={id('phone')}
                name="phone"
                type="tel"
                autoComplete="tel"
                maxLength={30}
                required={phone === 'required'}
                data-field-label="Phone"
                data-field-type="tel"
                data-field-required={phone === 'required' ? '' : undefined}
              />
            </div>
          )}
          <div className="field">
            <label className="label" htmlFor={id('message')}>
              {messageLabel}
              {message === 'optional' && <OptionalMark />}
            </label>
            <textarea
              className="input"
              id={id('message')}
              name="message"
              rows={5}
              maxLength={5000}
              placeholder={messagePlaceholder}
              required={message === 'required'}
              data-field-label={messageLabel}
              data-field-type="textarea"
              data-field-required={message === 'required' ? '' : undefined}
            />
          </div>
        </>
      )}
      {turnstileSiteKey && !preview && !native && (
        <div className="cf-turnstile" data-sitekey={turnstileSiteKey} />
      )}
      <output className="form-status" aria-live="polite" data-form-status="" />
      {consentText && <p className="muted form-consent">{consentText}</p>}
      {stepped && (
        // LF2.2: shown by the runtime script, which then shows one step at a time.
        <div className="form-steps-nav" data-form-steps-nav="" hidden>
          <button type="button" className="btn btn-secondary btn-lg" data-step-back="">
            Back
          </button>
          <button
            type="button"
            className={join('btn btn-lg', look.buttonClassName)}
            data-step-next=""
          >
            Next
          </button>
        </div>
      )}
      <button type="submit" className={join('btn btn-lg', look.buttonClassName)} disabled={preview}>
        {submitLabel}
      </button>
      {preview && (
        <p id={id('preview-note')} className="muted form-note">
          Your form goes live when you publish.
        </p>
      )}
    </form>
  );
}
