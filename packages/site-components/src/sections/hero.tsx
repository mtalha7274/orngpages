import { CtaLink } from '../primitives/CtaLink';
import { Container, SectionShell } from '../primitives/layout';
import { ResponsiveImage } from '../primitives/ResponsiveImage';
import { Eyebrow, SectionHeading } from '../primitives/typography';
import { cx } from '../utils/cx';
import type { SectionComponentProps, SectionOf } from './types';

function HeroActions({
  section,
  inverse = false,
}: {
  section: SectionOf<'hero'>;
  inverse?: boolean;
}) {
  const { primaryCta, secondaryCta } = section.content;
  return (
    <div className="cluster hero-actions">
      <CtaLink cta={primaryCta} size="lg" look={inverse ? 'inverse' : 'primary'} />
      {secondaryCta && (
        <CtaLink cta={secondaryCta} size="lg" look={inverse ? 'inverse-outline' : 'secondary'} />
      )}
    </div>
  );
}

function HeroText({ section, inverse = false }: { section: SectionOf<'hero'>; inverse?: boolean }) {
  const { eyebrow, headline, subheadline, headlineSize } = section.content;
  return (
    <div className="hero-text stack">
      {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
      <SectionHeading sectionId={section.id} className={cx('hero-title', `is-${headlineSize}`)}>
        {headline}
      </SectionHeading>
      {subheadline && <p className="lead">{subheadline}</p>}
      <HeroActions section={section} inverse={inverse} />
    </div>
  );
}

export function HeroCentered({ section }: SectionComponentProps<'hero'>) {
  const { image } = section.content;
  return (
    <SectionShell section={section} className="hero is-centered">
      <Container narrow>
        <HeroText section={section} />
      </Container>
      {image && (
        <Container className="hero-media">
          <ResponsiveImage
            image={image}
            priority
            sizes="(min-width: 72rem) 72rem, 100vw"
            className="rounded-media is-wide"
          />
        </Container>
      )}
    </SectionShell>
  );
}

export function HeroSplitImage({ section }: SectionComponentProps<'hero'>) {
  const { image } = section.content;
  return (
    <SectionShell section={section} className="hero is-split">
      <Container className="split">
        <HeroText section={section} />
        {image && (
          <ResponsiveImage
            image={image}
            priority
            sizes="(min-width: 60rem) 36rem, 100vw"
            className="rounded-media"
          />
        )}
      </Container>
    </SectionShell>
  );
}

export function HeroImageBackground({ section }: SectionComponentProps<'hero'>) {
  const { image } = section.content;
  return (
    <SectionShell section={section} className="hero is-image-background">
      {image && (
        <ResponsiveImage image={image} priority sizes="100vw" className="hero-background" />
      )}
      {/* The overlay keeps white text readable (AA) over any photo. */}
      <div className="hero-overlay" aria-hidden="true" />
      <Container narrow className="hero-foreground">
        <HeroText section={section} inverse />
      </Container>
    </SectionShell>
  );
}

/** Magazine layout: an oversized display headline, with a tall photo offset over a tinted block. */
export function HeroEditorial({ section }: SectionComponentProps<'hero'>) {
  const { eyebrow, headline, subheadline, image } = section.content;
  return (
    <SectionShell section={section} className="hero is-editorial">
      <Container className="hero-editorial">
        <div className="hero-editorial-head">
          {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
          <SectionHeading sectionId={section.id} className="hero-title is-display">
            {headline}
          </SectionHeading>
        </div>
        <div className="hero-editorial-aside stack">
          {subheadline && <p className="lead">{subheadline}</p>}
          <HeroActions section={section} />
        </div>
        {image && (
          <div className="hero-editorial-media">
            <ResponsiveImage
              image={image}
              priority
              sizes="(min-width: 60rem) 30rem, 100vw"
              className="hero-editorial-image"
            />
          </div>
        )}
      </Container>
    </SectionShell>
  );
}

/** A dark, high-contrast band: huge headline, the supporting line beside it, an optional photo strip below. */
export function HeroStatement({ section }: SectionComponentProps<'hero'>) {
  const { eyebrow, headline, subheadline, image } = section.content;
  return (
    <SectionShell section={section} className="hero is-statement">
      <Container className="hero-statement">
        {eyebrow && <Eyebrow>{eyebrow}</Eyebrow>}
        <SectionHeading sectionId={section.id} className="hero-title is-display">
          {headline}
        </SectionHeading>
        <div className="hero-statement-foot">
          {subheadline && <p className="lead">{subheadline}</p>}
          <HeroActions section={section} />
        </div>
      </Container>
      {image && (
        <Container className="hero-media">
          <ResponsiveImage
            image={image}
            priority
            sizes="(min-width: 72rem) 72rem, 100vw"
            className="hero-statement-image"
          />
        </Container>
      )}
    </SectionShell>
  );
}
