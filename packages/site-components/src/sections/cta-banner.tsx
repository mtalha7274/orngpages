import { CtaLink } from '../primitives/CtaLink';
import { Container, SectionShell } from '../primitives/layout';
import { ResponsiveImage } from '../primitives/ResponsiveImage';
import { SectionHeading } from '../primitives/typography';
import type { SectionComponentProps, SectionOf } from './types';

function BannerText({
  section,
  look,
}: {
  section: SectionOf<'cta-banner'>;
  look: 'on-primary' | 'inverse';
}) {
  const { headline, body, cta } = section.content;
  return (
    <Container narrow className="stack is-centered-text">
      <SectionHeading sectionId={section.id}>{headline}</SectionHeading>
      {body && <p className="cta-body">{body}</p>}
      <CtaLink cta={cta} look={look} size="lg" />
    </Container>
  );
}

export function CtaBannerSolid({ section }: SectionComponentProps<'cta-banner'>) {
  return (
    <SectionShell section={section} className="cta-banner is-solid">
      <BannerText section={section} look="on-primary" />
    </SectionShell>
  );
}

export function CtaBannerImage({ section }: SectionComponentProps<'cta-banner'>) {
  const { image } = section.content;
  return (
    <SectionShell section={section} className="cta-banner is-image">
      {image && <ResponsiveImage image={image} sizes="100vw" className="cta-background" />}
      <div className="cta-overlay" aria-hidden="true" />
      <BannerText section={section} look="inverse" />
    </SectionShell>
  );
}

/** Edge to edge: a photo on one half, the message on a brand-coloured half. */
export function CtaBannerSplitPhoto({ section }: SectionComponentProps<'cta-banner'>) {
  const { headline, body, cta, image } = section.content;
  return (
    <SectionShell section={section} padded={false} className="cta-banner is-split-photo">
      <div className="cta-split">
        {image && (
          <ResponsiveImage
            image={image}
            sizes="(min-width: 60rem) 50vw, 100vw"
            className="cta-split-image"
          />
        )}
        <div className="cta-split-panel stack">
          <SectionHeading sectionId={section.id} className="cta-title">
            {headline}
          </SectionHeading>
          {body && <p className="cta-body">{body}</p>}
          <div>
            <CtaLink cta={cta} look="on-primary" size="lg" />
          </div>
        </div>
      </div>
    </SectionShell>
  );
}

/** A tall edge-to-edge photo with an oversized headline anchored bottom-left. */
export function CtaBannerFullBleed({ section }: SectionComponentProps<'cta-banner'>) {
  const { headline, body, cta, image } = section.content;
  return (
    <SectionShell section={section} className="cta-banner is-full-bleed">
      {image && <ResponsiveImage image={image} sizes="100vw" className="cta-background" />}
      <div className="cta-overlay" aria-hidden="true" />
      <Container className="stack cta-full-bleed">
        <SectionHeading sectionId={section.id} className="cta-title">
          {headline}
        </SectionHeading>
        {body && <p className="cta-body">{body}</p>}
        <div>
          <CtaLink cta={cta} look="inverse" size="lg" />
        </div>
      </Container>
    </SectionShell>
  );
}
