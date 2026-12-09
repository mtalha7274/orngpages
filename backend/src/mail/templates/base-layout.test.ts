import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderEmailLayout } from './base-layout';

describe('renderEmailLayout', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('renders a stable snapshot', () => {
    vi.stubEnv('APP_URL', 'https://example.com/');
    const email = renderEmailLayout({
      previewText: 'Verify your email to finish setting up OrngPages.',
      heading: 'Verify your email',
      paragraphs: ['Click the button below to verify your email address.'],
      cta: { label: 'Verify email', url: 'https://example.com/verify?token=abc' },
      footerNote: "If you didn't request this, you can ignore this email.",
    });
    expect(email).toMatchSnapshot();
  });

  it('produces a plain-text fallback without HTML tags', () => {
    const email = renderEmailLayout({
      previewText: 'preview',
      heading: 'Heading',
      paragraphs: ['A <strong>bold</strong> paragraph.'],
    });
    expect(email.text).not.toContain('<');
    expect(email.text).toContain('A bold paragraph.');
  });

  it("shows the business's name, not ours, on an owner's emails", () => {
    const email = renderEmailLayout({
      previewText: 'preview',
      heading: 'Order received',
      paragraphs: ['Thanks!'],
      brand: { name: 'Maple Street Bakery', ours: false },
    });
    expect(email.html).toContain('Maple Street Bakery');
    expect(email.html).not.toContain('OrngPages');
  });

  it('stays light: light only declared, no dark palette, the logo image, an outlined black button', () => {
    vi.stubEnv('APP_URL', 'https://example.com');
    const { html } = renderEmailLayout({
      previewText: 'preview',
      heading: 'Your site is ready',
      paragraphs: ['Put it online.'],
      cta: { label: 'Publish my site', url: 'https://example.com/publish' },
    });
    expect(html).toContain('<meta name="color-scheme" content="light only" />');
    expect(html).not.toContain('prefers-color-scheme');
    expect(html).not.toContain('data-ogsc');
    expect(html).toContain('src="https://example.com/email-logo.png"');
    // The black fill sits on the cell (bgcolor) and on the link, with a mid-grey outline that keeps the pill
    // visible when Gmail's app darkens the card around it.
    expect(html).toMatch(
      /<td align="center" bgcolor="#151412" style="[^"]*border:1\.5px solid #8a8780/,
    );
  });

  it('draws the mark with its eyes in the upper half when there is no app address', () => {
    vi.stubEnv('APP_URL', '');
    const { html } = renderEmailLayout({ previewText: 'p', heading: 'H', paragraphs: ['x'] });
    expect(html).not.toContain('email-logo.png');
    expect(html).toContain('margin:8px 1.5px 0');
  });
});
