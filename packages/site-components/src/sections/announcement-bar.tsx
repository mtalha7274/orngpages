import { Container, SectionShell } from '../primitives/layout';
import { useHref } from '../primitives/use-href';
import type { SectionComponentProps } from './types';

export function AnnouncementBarSimple({ section }: SectionComponentProps<'announcement-bar'>) {
  const { text, link } = section.content;
  const href = useHref(link?.target ?? '#');

  return (
    <SectionShell section={section} as="div" padded={false}>
      <Container className="announcement">
        <p>
          {text}
          {link && (
            <>
              {' '}
              <a href={href}>{link.label}</a>
            </>
          )}
        </p>
      </Container>
    </SectionShell>
  );
}
