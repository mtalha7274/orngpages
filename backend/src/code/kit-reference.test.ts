import { describe, expect, it } from 'vitest';
import { AppSchemaSchema } from '@repo/shared/app';
import { typeCheckSite } from './build/type-check';
import { KIT_REFERENCE, kitUsageHints } from './kit-reference';

describe('KIT_REFERENCE (FOLLOW-THROUGH-PLAN T4.1)', () => {
  it('every usage line type-checks against the real kit', async () => {
    const statements = KIT_REFERENCE.filter((entry) => entry.usage.startsWith('const '));
    const elements = KIT_REFERENCE.filter((entry) => !entry.usage.startsWith('const '));
    const source = `import { ${KIT_REFERENCE.map((entry) => entry.name).join(', ')} } from '@orngpages/site-kit';

export default function KitReference() {
  ${statements.map((entry) => entry.usage).join('\n  ')}
  return (
    <div>
      ${elements.map((entry) => entry.usage).join('\n      ')}
    </div>
  );
}
`;
    const check = await typeCheckSite(new Map([['src/sections/KitReference.tsx', source]]));
    const diagnostics = [...check.errors, ...check.warnings];
    expect(diagnostics).toEqual([]);
  }, 30_000);

  // fix/store-intent: the order request form the order-form note asks for builds against the real kit.
  it('an order request form (LeadForm with a message label and hint) type-checks', async () => {
    const source = `import { LeadForm } from '@orngpages/site-kit';

export default function OrderCake() {
  return (
    <LeadForm
      formKey="order"
      submitLabel="Send order request"
      message="required"
      messageLabel="Your order"
      messagePlaceholder="Which cake, size, pickup date and any note"
    />
  );
}
`;
    const check = await typeCheckSite(new Map([['src/pages/OrderCake.tsx', source]]));
    const diagnostics = [...check.errors, ...check.warnings];
    expect(diagnostics).toEqual([]);
  }, 30_000);

  // CLONE-IMPORT-PLAN CN5.3: a cloned form's look (labels in the boxes, two columns, the site's classes) builds.
  it('a LeadForm matching a design (labels, columns, classes) type-checks', async () => {
    const source = `import { LeadForm } from '@orngpages/site-kit';

export default function Contact() {
  return (
    <LeadForm
      formKey="contact"
      submitLabel="Send message"
      labels="placeholder"
      columns={2}
      fields={[
        { name: 'name', label: 'Your Name *', required: true, column: 1 },
        { name: 'email', label: 'Your Email *', type: 'email', required: true },
        'phone',
        { name: 'message', label: 'Your Message *', type: 'textarea', required: true, column: 2 },
      ]}
      className="mx-auto max-w-5xl"
      fieldClassName="gap-0"
      inputClassName="bg-white border-0 rounded px-5 py-4"
      labelClassName="text-white"
      buttonClassName="mx-auto w-auto rounded bg-amber-400 px-10 py-5 text-lg font-bold uppercase"
    />
  );
}
`;
    const check = await typeCheckSite(new Map([['src/sections/Contact.tsx', source]]));
    const diagnostics = [...check.errors, ...check.warnings];
    expect(diagnostics).toEqual([]);
  }, 30_000);

  // BUILDER-QUALITY-PLAN BQ9: models read useQuery like useRecords; both readings build.
  it("useQuery's list also has useRecords' shape", async () => {
    const schema = AppSchemaSchema.parse({
      version: 1,
      collections: { menu: { label: 'Menu', kind: 'content', fields: { name: { type: 'text' } } } },
    });
    const source = `import { useQuery } from '@orngpages/site-kit';

export default function Menu() {
  const dishes = useQuery('menu');
  const { records, loading, error } = useQuery('menu', { limit: 4 });
  if (loading || error) return null;
  return <ul>{[...dishes, ...records].map((dish) => <li key={dish.id}>{dish.name}</li>)}</ul>;
}
`;
    const check = await typeCheckSite(new Map([['src/sections/Menu.tsx', source]]), schema);
    const diagnostics = [...check.errors, ...check.warnings];
    expect(diagnostics).toEqual([]);
  }, 30_000);

  it('names the usage for the kit components a build error mentions', () => {
    const hints = kitUsageHints(
      "src/sections/JoinCta.tsx:23:12: Property 'formKey' is missing in type '{}' but required in type 'LeadFormProps'.",
    );
    expect(hints).toHaveLength(1);
    expect(hints[0]).toContain('formKey');
    expect(kitUsageHints('src/Layout.tsx:3:1: Cannot find name foo')).toEqual([]);
  });
});
