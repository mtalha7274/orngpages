import type { Section } from '@repo/shared';
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { buildFixtureSection, DEMO_PAGE_SECTIONS, MINIMAL_SETTINGS } from './fixtures';
import { formatTime } from './sections/hours-location';
import { renderSite } from './test/render-site';
import { UnknownSectionError } from './SiteRenderer';

const demo = (type: Section['type']) =>
  DEMO_PAGE_SECTIONS.find((section) => section.type === type)!;

describe('SiteRenderer', () => {
  it('renders visible sections in order inside header, main and footer landmarks', () => {
    const hiddenFaq = { ...demo('faq'), isVisible: false };
    const shuffled = [
      ...DEMO_PAGE_SECTIONS.filter((section) => section.type !== 'faq'),
      hiddenFaq,
    ].toReversed();
    const { container } = renderSite(shuffled);

    const order = [...container.querySelectorAll('[data-section-type]')].map((element) =>
      element.getAttribute('data-section-type'),
    );
    expect(order).toEqual(
      DEMO_PAGE_SECTIONS.filter((section) => section.type !== 'faq').map((section) => section.type),
    );
    expect(screen.getByRole('banner')).toHaveAttribute('data-section-type', 'navbar');
    expect(
      within(screen.getByRole('main')).queryByText('Questions & answers'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('contentinfo')).toHaveAttribute('data-section-type', 'footer');
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main');
  });

  it('uses the hero headline as the only <h1>', () => {
    renderSite(DEMO_PAGE_SECTIONS);
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('Sparkling pools, zero hassle');
  });

  it('falls back to the business name as the <h1> when there is no hero', () => {
    renderSite(DEMO_PAGE_SECTIONS.filter((section) => section.type !== 'hero'));
    const headings = screen.getAllByRole('heading', { level: 1 });
    expect(headings).toHaveLength(1);
    expect(headings[0]).toHaveTextContent('Crystal Clear Pools');
  });

  it('resolves section:@type links to the first section of that type', () => {
    renderSite(DEMO_PAGE_SECTIONS);
    expect(screen.getAllByRole('link', { name: 'Get a free quote' })[0]).toHaveAttribute(
      'href',
      '#s-demo-contact-form',
    );
  });

  it('builds navbar links from the sections on the page', () => {
    renderSite(DEMO_PAGE_SECTIONS);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual(['About', 'Services', 'Gallery', 'Reviews', 'FAQ']);
  });

  it('throws for unknown variants when rendering static pages', () => {
    const broken = { ...demo('hero'), variant: 'diagonal' } as unknown as Section;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => renderSite([broken])).toThrow(UnknownSectionError);
  });

  it('shows a placeholder and reports unknown variants in preview', async () => {
    const onSectionError = vi.fn<(error: unknown) => void>();
    const broken = { ...demo('hero'), variant: 'diagonal' } as unknown as Section;
    renderSite([broken, demo('footer')], { mode: 'preview', onSectionError });

    expect(screen.getByText("This section isn't available yet.")).toBeInTheDocument();
    await vi.waitFor(() =>
      expect(onSectionError).toHaveBeenCalledWith(
        expect.objectContaining({ sectionId: 'demo-hero' }),
      ),
    );
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
  });

  it('isolates a section that crashes in preview', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onSectionError = vi.fn<(error: unknown) => void>();
    const testimonials = demo('testimonials');
    const crashing = {
      ...testimonials,
      content: {
        ...testimonials.content,
        items: [{ quote: 'Great', author: 'A', rating: 9, isPlaceholder: false }],
      },
    } as Section;
    renderSite([crashing, demo('footer')], { mode: 'preview', onSectionError });

    expect(screen.getByText("This section couldn't be displayed.")).toBeInTheDocument();
    expect(onSectionError).toHaveBeenCalledWith(
      expect.objectContaining({ sectionId: 'demo-testimonials' }),
    );
    expect(screen.getByRole('contentinfo')).toBeInTheDocument();
  });

  it('blocks navigation away from the page in preview but lets anchors scroll', () => {
    const onNavigationBlocked = vi.fn<(href: string) => void>();
    renderSite(DEMO_PAGE_SECTIONS, { mode: 'preview', onNavigationBlocked });

    const external = screen.getByRole('link', { name: 'Read our reviews' });
    expect(fireEvent.click(external)).toBe(false);
    expect(onNavigationBlocked).toHaveBeenCalledWith(
      'https://www.yelp.com/biz/crystal-clear-pools',
    );

    expect(fireEvent.click(screen.getByRole('link', { name: 'Skip to content' }))).toBe(true);
  });

  it('renders a real, submittable form on published pages', () => {
    const { container } = renderSite([demo('contact-form')], { turnstileSiteKey: 'site-key' });
    const form = container.querySelector('form')!;
    expect(form).toHaveAttribute('method', 'post');
    expect(form).toHaveAttribute('action', '/_forms/contact');
    expect(container.querySelector('input[name="formKey"]')).toHaveValue('quote');
    expect(container.querySelector('.hp input[name="company"]')).toHaveAttribute('tabindex', '-1');
    expect(container.querySelector('.cf-turnstile')).toHaveAttribute('data-sitekey', 'site-key');
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled();
  });

  it('disables the form in preview and explains why', () => {
    renderSite([demo('contact-form')], { mode: 'preview', turnstileSiteKey: 'site-key' });
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
    expect(screen.getByText('Your form goes live when you publish.')).toBeInTheDocument();
    expect(document.querySelector('.cf-turnstile')).toBeNull();
  });

  it('uses responsive images with explicit dimensions and loads the hero eagerly', () => {
    const { container } = renderSite([demo('hero'), demo('gallery')]);
    const [heroImage, galleryImage] = container.querySelectorAll('img');
    expect(heroImage).toHaveAttribute('loading', 'eager');
    expect(heroImage).toHaveAttribute('width', '1600');
    expect(heroImage?.getAttribute('srcset')).toMatch(/ 800w, .* 1600w$/);
    expect(galleryImage).toHaveAttribute('loading', 'lazy');
  });

  it('renders missing assets as a placeholder in preview and omits them when publishing', () => {
    const hero = buildFixtureSection('hero', 'split-image', 'typical');
    const missing = {
      ...hero,
      content: { ...hero.content, image: { assetId: 'deleted' } },
    } as Section;
    const { container, unmount } = renderSite([missing], { mode: 'preview' });
    expect(container.querySelector('.image-missing')).not.toBeNull();
    unmount();
    expect(renderSite([missing]).container.querySelector('img')).toBeNull();
  });

  it('lists hours with a data-day hook, closed days and a deterministic footer year', () => {
    const { container } = renderSite([demo('hours-location'), demo('footer')], { year: 2031 });
    expect(container.querySelector('tr[data-day="sat"] td')).toHaveTextContent('9 AM – 2:30 PM');
    expect(container.querySelector('tr[data-day="sun"] td')).toHaveTextContent('Closed');
    expect(container.querySelector('[data-current-year]')).toHaveTextContent('2031');
    expect(screen.getByRole('link', { name: 'Instagram' })).toHaveAttribute(
      'href',
      'https://instagram.com/crystalclearpools',
    );
  });

  it('copes with minimal business details', () => {
    renderSite(
      [
        buildFixtureSection('navbar', 'logo-left', 'minimal'),
        buildFixtureSection('footer', 'columns', 'minimal'),
      ],
      {
        siteSettings: MINIMAL_SETTINGS,
      },
    );
    expect(screen.getAllByText('Crystal Clear Pools').length).toBeGreaterThan(0);
  });
});

describe('formatTime', () => {
  it.each([
    ['08:00', '8 AM'],
    ['12:00', '12 PM'],
    ['00:30', '12:30 AM'],
    ['17:45', '5:45 PM'],
  ])('%s → %s', (input, expected) => {
    expect(formatTime(input)).toBe(expected);
  });
});
