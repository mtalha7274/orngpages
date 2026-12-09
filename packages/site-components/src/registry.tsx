import type { Section, SectionType, SectionVariant } from '@repo/shared';
import type { ComponentType } from 'react';
import { AboutEditorial, AboutOverlap, AboutStory, AboutTextImage } from './sections/about';
import { AnnouncementBarSimple } from './sections/announcement-bar';
import { ContactFormSimple, ContactFormWithDetails } from './sections/contact-form';
import {
  CtaBannerFullBleed,
  CtaBannerImage,
  CtaBannerSolid,
  CtaBannerSplitPhoto,
} from './sections/cta-banner';
import { FaqAccordion, FaqTwoColumn } from './sections/faq';
import { FooterColumns, FooterSimple } from './sections/footer';
import { GalleryCarousel, GalleryGrid, GalleryMasonry, GalleryMosaic } from './sections/gallery';
import {
  HeroCentered,
  HeroEditorial,
  HeroImageBackground,
  HeroSplitImage,
  HeroStatement,
} from './sections/hero';
import { HoursLocationMapCard, HoursLocationSimple } from './sections/hours-location';
import { NavbarCentered, NavbarLogoLeft } from './sections/navbar';
import {
  ServicesBento,
  ServicesCards,
  ServicesList,
  ServicesNumbered,
  ServicesPriceList,
} from './sections/services';
import {
  TestimonialsCards,
  TestimonialsPullQuote,
  TestimonialsSingleQuote,
} from './sections/testimonials';
import type { SectionComponentProps } from './sections/types';

/** Every type and variant defined in @repo/shared must have a component, or this file fails to compile (F3.5.4). */
export type SectionComponentRegistry = {
  readonly [T in SectionType]: {
    readonly [V in SectionVariant<T>]: ComponentType<SectionComponentProps<T>>;
  };
};

export const SECTION_COMPONENTS = {
  'announcement-bar': { simple: AnnouncementBarSimple },
  navbar: { 'logo-left': NavbarLogoLeft, centered: NavbarCentered },
  hero: {
    centered: HeroCentered,
    'split-image': HeroSplitImage,
    'image-background': HeroImageBackground,
    editorial: HeroEditorial,
    statement: HeroStatement,
  },
  about: {
    'text-image': AboutTextImage,
    story: AboutStory,
    editorial: AboutEditorial,
    overlap: AboutOverlap,
  },
  services: {
    cards: ServicesCards,
    list: ServicesList,
    'price-list': ServicesPriceList,
    numbered: ServicesNumbered,
    bento: ServicesBento,
  },
  gallery: {
    grid: GalleryGrid,
    masonry: GalleryMasonry,
    carousel: GalleryCarousel,
    mosaic: GalleryMosaic,
  },
  testimonials: {
    cards: TestimonialsCards,
    'single-quote': TestimonialsSingleQuote,
    'pull-quote': TestimonialsPullQuote,
  },
  'cta-banner': {
    solid: CtaBannerSolid,
    image: CtaBannerImage,
    'split-photo': CtaBannerSplitPhoto,
    'full-bleed': CtaBannerFullBleed,
  },
  faq: { accordion: FaqAccordion, 'two-column': FaqTwoColumn },
  'hours-location': { 'map-card': HoursLocationMapCard, simple: HoursLocationSimple },
  'contact-form': { simple: ContactFormSimple, 'with-details': ContactFormWithDetails },
  footer: { simple: FooterSimple, columns: FooterColumns },
} as const satisfies SectionComponentRegistry;

type AnySectionComponent = ComponentType<{ section: Section }>;

export function resolveSectionComponent(type: string, variant: string): AnySectionComponent | null {
  const variants = SECTION_COMPONENTS as unknown as Partial<
    Record<string, Partial<Record<string, AnySectionComponent>>>
  >;
  return variants[type]?.[variant] ?? null;
}
