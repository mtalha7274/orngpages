import { Container, SectionShell } from '../primitives/layout';
import { SafeMarkdown } from '../primitives/SafeMarkdown';
import { SectionHeader } from '../primitives/SectionHeader';
import type { SectionComponentProps } from './types';

export function FaqAccordion({ section }: SectionComponentProps<'faq'>) {
  const { heading, items } = section.content;
  return (
    <SectionShell section={section} className="faq is-accordion">
      <Container narrow>
        <SectionHeader sectionId={section.id} heading={heading} />
        <div className="faq-list">
          {items.map((item) => (
            <details key={item.question} className="faq-item">
              <summary>
                <h3 className="faq-question">{item.question}</h3>
                <span className="faq-toggle" aria-hidden="true" />
              </summary>
              <SafeMarkdown source={item.answer} className="faq-answer muted-prose" />
            </details>
          ))}
        </div>
      </Container>
    </SectionShell>
  );
}

export function FaqTwoColumn({ section }: SectionComponentProps<'faq'>) {
  const { heading, items } = section.content;
  return (
    <SectionShell section={section} surface className="faq is-two-column">
      <Container>
        <SectionHeader sectionId={section.id} heading={heading} />
        <div className="faq-columns">
          {items.map((item) => (
            <div key={item.question} className="faq-entry">
              <h3>{item.question}</h3>
              <SafeMarkdown source={item.answer} className="muted-prose" />
            </div>
          ))}
        </div>
      </Container>
    </SectionShell>
  );
}
