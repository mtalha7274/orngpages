import type { AboutContent } from '@repo/shared';
import { Container, SectionShell } from '../primitives/layout';
import { ResponsiveImage } from '../primitives/ResponsiveImage';
import { SafeMarkdown } from '../primitives/SafeMarkdown';
import { SectionHeading } from '../primitives/typography';
import { cx } from '../utils/cx';
import type { SectionComponentProps } from './types';

function Highlights({
  items,
  className,
}: {
  items: AboutContent['highlights'];
  className?: string;
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <dl className={cx('highlights', className)}>
      {items.map((item) => (
        <div key={`${item.label}|${item.value}`} data-placeholder={item.isPlaceholder || undefined}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function AboutTextImage({ section }: SectionComponentProps<'about'>) {
  const { heading, body, image, highlights } = section.content;
  return (
    <SectionShell section={section} className="about is-text-image">
      <Container className="split">
        <div className="stack">
          <SectionHeading sectionId={section.id}>{heading}</SectionHeading>
          <SafeMarkdown source={body} className="muted-prose" />
          <Highlights items={highlights} />
        </div>
        {image && (
          <ResponsiveImage
            image={image}
            sizes="(min-width: 60rem) 36rem, 100vw"
            className="rounded-media"
          />
        )}
      </Container>
    </SectionShell>
  );
}

export function AboutStory({ section }: SectionComponentProps<'about'>) {
  const { heading, body, highlights } = section.content;
  return (
    <SectionShell section={section} surface className="about is-story">
      <Container narrow className="stack is-centered-text">
        <SectionHeading sectionId={section.id}>{heading}</SectionHeading>
        <SafeMarkdown source={body} className="lead-prose" />
        <Highlights items={highlights} />
      </Container>
    </SectionShell>
  );
}

/** A large heading beside the story, an optional wide photo, and the highlights as a ruled strip. */
export function AboutEditorial({ section }: SectionComponentProps<'about'>) {
  const { heading, body, image, highlights } = section.content;
  return (
    <SectionShell section={section} className="about is-editorial">
      <Container className="stack about-editorial">
        <div className="about-editorial-intro">
          <SectionHeading sectionId={section.id} className="about-editorial-title">
            {heading}
          </SectionHeading>
          <SafeMarkdown source={body} className="lead-prose" />
        </div>
        {image && (
          <ResponsiveImage
            image={image}
            sizes="(min-width: 72rem) 72rem, 100vw"
            className="rounded-media is-wide"
          />
        )}
        <Highlights items={highlights} className="stat-strip" />
      </Container>
    </SectionShell>
  );
}

/** A large photo with the story on a card overlapping its edge. */
export function AboutOverlap({ section }: SectionComponentProps<'about'>) {
  const { heading, body, image, highlights } = section.content;
  return (
    <SectionShell section={section} className="about is-overlap">
      <Container className="about-overlap">
        {image && (
          <ResponsiveImage
            image={image}
            sizes="(min-width: 72rem) 44rem, 100vw"
            className="about-overlap-image"
          />
        )}
        <div className="about-overlap-card stack">
          <SectionHeading sectionId={section.id}>{heading}</SectionHeading>
          <SafeMarkdown source={body} className="muted-prose" />
          <Highlights items={highlights} />
        </div>
      </Container>
    </SectionShell>
  );
}
