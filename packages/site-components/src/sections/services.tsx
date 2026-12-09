import type { ServicesContent } from '@repo/shared';
import { Icon } from '../primitives/Icon';
import { Container, Grid, SectionShell } from '../primitives/layout';
import { ResponsiveImage } from '../primitives/ResponsiveImage';
import { SectionHeader } from '../primitives/SectionHeader';
import type { SectionComponentProps } from './types';

type ServiceItem = ServicesContent['items'][number];

const itemKey = (item: ServiceItem) =>
  `${item.title}|${item.price ?? ''}|${item.description ?? ''}`;

function ServiceMedia({ item }: { item: ServiceItem }) {
  if (item.image) {
    return (
      <ResponsiveImage
        image={item.image}
        sizes="(min-width: 64rem) 22rem, 100vw"
        className="service-image"
      />
    );
  }
  if (item.icon) {
    return (
      <span className="icon-badge">
        <Icon name={item.icon} />
      </span>
    );
  }
  return null;
}

export function ServicesCards({ section }: SectionComponentProps<'services'>) {
  const { heading, intro, items } = section.content;
  return (
    <SectionShell section={section} className="services is-cards">
      <Container>
        <SectionHeader sectionId={section.id} heading={heading} intro={intro} />
        <Grid as="ul" min="16rem" className="plain-list">
          {items.map((item) => (
            <li key={itemKey(item)} className="card service-card">
              <ServiceMedia item={item} />
              <h3>{item.title}</h3>
              {item.description && <p className="muted">{item.description}</p>}
              {item.price && <p className="price">{item.price}</p>}
            </li>
          ))}
        </Grid>
      </Container>
    </SectionShell>
  );
}

export function ServicesList({ section }: SectionComponentProps<'services'>) {
  const { heading, intro, items } = section.content;
  return (
    <SectionShell section={section} surface className="services is-list">
      <Container>
        <SectionHeader sectionId={section.id} heading={heading} intro={intro} centered={false} />
        <ul className="plain-list service-list">
          {items.map((item) => (
            <li key={itemKey(item)}>
              {item.icon && <Icon name={item.icon} className="service-list-icon" />}
              <div>
                <h3>{item.title}</h3>
                {item.description && <p className="muted">{item.description}</p>}
              </div>
            </li>
          ))}
        </ul>
      </Container>
    </SectionShell>
  );
}

export function ServicesPriceList({ section }: SectionComponentProps<'services'>) {
  const { heading, intro, items } = section.content;
  return (
    <SectionShell section={section} className="services is-price-list">
      <Container narrow>
        <SectionHeader sectionId={section.id} heading={heading} intro={intro} />
        <ul className="plain-list price-list">
          {items.map((item) => (
            <li key={itemKey(item)}>
              <div className="price-row">
                <h3>{item.title}</h3>
                <span className="price-leader" aria-hidden="true" />
                {item.price && <span className="price">{item.price}</span>}
              </div>
              {item.description && <p className="muted">{item.description}</p>}
            </li>
          ))}
        </ul>
      </Container>
    </SectionShell>
  );
}

/** An editorial index: heading on the left, services as ruled rows with large numerals. */
export function ServicesNumbered({ section }: SectionComponentProps<'services'>) {
  const { heading, intro, items } = section.content;
  return (
    <SectionShell section={section} className="services is-numbered">
      <Container className="services-numbered">
        <SectionHeader sectionId={section.id} heading={heading} intro={intro} centered={false} />
        <ol className="plain-list service-index">
          {items.map((item, index) => (
            <li key={itemKey(item)}>
              <span className="service-index-number" aria-hidden="true">
                {String(index + 1).padStart(2, '0')}
              </span>
              <div className="service-index-body">
                <h3>{item.title}</h3>
                {item.description && <p className="muted">{item.description}</p>}
              </div>
              {item.price && <p className="price">{item.price}</p>}
            </li>
          ))}
        </ol>
      </Container>
    </SectionShell>
  );
}

/** An asymmetric grid; the first service is a large brand-coloured feature tile. */
export function ServicesBento({ section }: SectionComponentProps<'services'>) {
  const { heading, intro, items } = section.content;
  return (
    <SectionShell section={section} surface className="services is-bento">
      <Container>
        <SectionHeader sectionId={section.id} heading={heading} intro={intro} centered={false} />
        <ul className="plain-list bento">
          {items.map((item, index) => (
            <li
              key={itemKey(item)}
              className={index === 0 ? 'card bento-tile is-feature' : 'card bento-tile'}
            >
              <ServiceMedia item={item} />
              <h3>{item.title}</h3>
              {item.description && <p className="muted">{item.description}</p>}
              {item.price && <p className="price">{item.price}</p>}
            </li>
          ))}
        </ul>
      </Container>
    </SectionShell>
  );
}
