import { sectionAnchorId } from '../anchors';
import { Container, SectionShell } from '../primitives/layout';
import { ResponsiveImage } from '../primitives/ResponsiveImage';
import { SectionHeader } from '../primitives/SectionHeader';
import { imageKey } from './image-key';
import type { SectionComponentProps, SectionOf } from './types';

function Figures({ section, sizes }: { section: SectionOf<'gallery'>; sizes: string }) {
  return (
    <>
      {section.content.images.map(({ image, caption }) => (
        <li key={`${imageKey(image)}|${caption ?? ''}`}>
          <figure>
            <ResponsiveImage image={image} sizes={sizes} className="gallery-image" />
            {caption && <figcaption>{caption}</figcaption>}
          </figure>
        </li>
      ))}
    </>
  );
}

export function GalleryGrid({ section }: SectionComponentProps<'gallery'>) {
  return (
    <SectionShell section={section} className="gallery is-grid">
      <Container>
        <SectionHeader sectionId={section.id} heading={section.content.heading} />
        <ul className="plain-list gallery-grid">
          <Figures
            section={section}
            sizes="(min-width: 64rem) 22rem, (min-width: 40rem) 50vw, 100vw"
          />
        </ul>
      </Container>
    </SectionShell>
  );
}

export function GalleryMasonry({ section }: SectionComponentProps<'gallery'>) {
  return (
    <SectionShell section={section} className="gallery is-masonry">
      <Container>
        <SectionHeader sectionId={section.id} heading={section.content.heading} />
        <ul className="plain-list gallery-masonry">
          <Figures
            section={section}
            sizes="(min-width: 64rem) 22rem, (min-width: 40rem) 50vw, 100vw"
          />
        </ul>
      </Container>
    </SectionShell>
  );
}

/** Bento mosaic: the first photo large, the rest in tiles of mixed widths. */
export function GalleryMosaic({ section }: SectionComponentProps<'gallery'>) {
  return (
    <SectionShell section={section} className="gallery is-mosaic">
      <Container>
        <SectionHeader sectionId={section.id} heading={section.content.heading} />
        <ul className="plain-list gallery-mosaic">
          <Figures section={section} sizes="(min-width: 64rem) 36rem, 100vw" />
        </ul>
      </Container>
    </SectionShell>
  );
}

/** Scroll-snap carousel. Prev/next are plain anchors to neighbouring slides, so it works without JavaScript. */
export function GalleryCarousel({ section }: SectionComponentProps<'gallery'>) {
  const { images, heading } = section.content;
  const slideId = (index: number) => `${sectionAnchorId(section.id)}-slide-${index + 1}`;

  return (
    <SectionShell section={section} surface className="gallery is-carousel">
      <Container>
        <SectionHeader sectionId={section.id} heading={heading} />
        <ul className="plain-list carousel" aria-label={heading ? `${heading} photos` : 'Photos'}>
          {images.map(({ image, caption }, index) => (
            <li
              key={`${imageKey(image)}|${caption ?? ''}`}
              id={slideId(index)}
              className="carousel-slide"
            >
              <figure>
                <ResponsiveImage
                  image={image}
                  sizes="(min-width: 64rem) 56rem, 90vw"
                  className="gallery-image"
                />
                <figcaption>
                  {caption && <span>{caption}</span>}
                  <span className="muted">
                    {index + 1} of {images.length}
                  </span>
                </figcaption>
              </figure>
              {images.length > 1 && (
                <div className="carousel-controls">
                  <a
                    href={`#${slideId((index - 1 + images.length) % images.length)}`}
                    className="btn btn-secondary"
                  >
                    <span aria-hidden="true">←</span>
                    <span className="sr-only">Previous photo</span>
                  </a>
                  <a
                    href={`#${slideId((index + 1) % images.length)}`}
                    className="btn btn-secondary"
                  >
                    <span aria-hidden="true">→</span>
                    <span className="sr-only">Next photo</span>
                  </a>
                </div>
              )}
            </li>
          ))}
        </ul>
      </Container>
    </SectionShell>
  );
}
