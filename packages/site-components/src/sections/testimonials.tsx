import type { TestimonialsContent } from '@repo/shared';
import { Container, Grid, SectionShell } from '../primitives/layout';
import { SectionHeader } from '../primitives/SectionHeader';
import { SectionHeading } from '../primitives/typography';
import { cx } from '../utils/cx';
import type { SectionComponentProps } from './types';

type Testimonial = TestimonialsContent['items'][number];

function Stars({ rating }: { rating: number }) {
  return (
    <p className="stars">
      <span className="sr-only">Rated {rating} out of 5</span>
      <span aria-hidden="true">
        {'★'.repeat(rating)}
        {'☆'.repeat(5 - rating)}
      </span>
    </p>
  );
}

function Quote({
  item,
  large = false,
  small = false,
}: {
  item: Testimonial;
  large?: boolean;
  small?: boolean;
}) {
  return (
    <figure
      className={cx('testimonial', large ? 'is-large' : small ? 'is-small' : 'card')}
      data-placeholder={item.isPlaceholder || undefined}
    >
      {item.rating && <Stars rating={item.rating} />}
      <blockquote>
        <p>“{item.quote}”</p>
      </blockquote>
      <figcaption>
        <strong>{item.author}</strong>
        {item.detail && <span className="muted">{item.detail}</span>}
      </figcaption>
    </figure>
  );
}

export function TestimonialsCards({ section }: SectionComponentProps<'testimonials'>) {
  const { heading, items } = section.content;
  return (
    <SectionShell section={section} surface className="testimonials is-cards">
      <Container>
        <SectionHeader sectionId={section.id} heading={heading} />
        <Grid as="ul" min="18rem" className="plain-list">
          {items.map((item) => (
            <li key={`${item.author}|${item.quote}`}>
              <Quote item={item} />
            </li>
          ))}
        </Grid>
      </Container>
    </SectionShell>
  );
}

/** Shows the first review, large. */
export function TestimonialsSingleQuote({ section }: SectionComponentProps<'testimonials'>) {
  const { heading, items } = section.content;
  const [first] = items;
  return (
    <SectionShell section={section} className="testimonials is-single">
      <Container narrow className="stack is-centered-text">
        <SectionHeader sectionId={section.id} heading={heading} />
        {first && <Quote item={first} large />}
      </Container>
    </SectionShell>
  );
}

/** A brand-coloured band: the first review as a huge pull quote, the others small beneath. */
export function TestimonialsPullQuote({ section }: SectionComponentProps<'testimonials'>) {
  const { heading, items } = section.content;
  const [first, ...rest] = items;
  return (
    <SectionShell section={section} className="testimonials is-pull-quote">
      <Container className="stack">
        <SectionHeading sectionId={section.id} className="pull-quote-label">
          {heading}
        </SectionHeading>
        {first && (
          <figure className="pull-quote" data-placeholder={first.isPlaceholder || undefined}>
            <span className="pull-quote-mark" aria-hidden="true">
              “
            </span>
            {first.rating && <Stars rating={first.rating} />}
            <blockquote>
              <p>{first.quote}</p>
            </blockquote>
            <figcaption>
              <strong>{first.author}</strong>
              {first.detail && <span>{first.detail}</span>}
            </figcaption>
          </figure>
        )}
        {rest.length > 0 && (
          <ul className="plain-list pull-quote-more">
            {rest.map((item) => (
              <li key={`${item.author}|${item.quote}`}>
                <Quote item={item} small />
              </li>
            ))}
          </ul>
        )}
      </Container>
    </SectionShell>
  );
}
