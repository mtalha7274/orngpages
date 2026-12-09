import { useSiteRender } from '../context';
import { Container, SectionShell } from '../primitives/layout';
import { LeadFormFields } from '../primitives/LeadFormFields';
import { SectionHeader } from '../primitives/SectionHeader';
import { ContactDetails } from './contact-details';
import type { SectionComponentProps, SectionOf } from './types';

function ContactForm({ section }: { section: SectionOf<'contact-form'> }) {
  const { mode, formEndpoint, turnstileSiteKey } = useSiteRender();
  const { formKey, fields, submitLabel, successMessage, consentText } = section.content;
  return (
    <LeadFormFields
      idPrefix={`f-${section.id}`}
      formKey={formKey}
      phone={fields.phone}
      message={fields.message}
      submitLabel={submitLabel}
      successMessage={successMessage}
      consentText={consentText}
      preview={mode === 'preview'}
      formEndpoint={formEndpoint}
      turnstileSiteKey={turnstileSiteKey}
    />
  );
}

export function ContactFormSimple({ section }: SectionComponentProps<'contact-form'>) {
  const { heading, intro } = section.content;
  return (
    <SectionShell section={section} surface className="contact is-simple">
      <Container narrow>
        <SectionHeader sectionId={section.id} heading={heading} intro={intro} />
        <div className="card">
          <ContactForm section={section} />
        </div>
      </Container>
    </SectionShell>
  );
}

export function ContactFormWithDetails({ section }: SectionComponentProps<'contact-form'>) {
  const { siteSettings } = useSiteRender();
  const { heading, intro } = section.content;
  return (
    <SectionShell section={section} className="contact is-with-details">
      <Container className="split is-top">
        <div className="stack">
          <SectionHeader sectionId={section.id} heading={heading} intro={intro} centered={false} />
          <ContactDetails settings={siteSettings} />
        </div>
        <div className="card">
          <ContactForm section={section} />
        </div>
      </Container>
    </SectionShell>
  );
}
