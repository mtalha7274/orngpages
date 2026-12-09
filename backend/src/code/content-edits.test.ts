import { describe, expect, it } from 'vitest';
import { applyContentEdit, applyContentOps } from './content-edits';

const HERO = `export default function Hero() {
  return (
    <section data-section-id="hero" className="section s-hero hero is-image-background">
      <img src="https://cdn.test/a.webp" srcSet="https://cdn.test/a-480.webp 480w" sizes="100vw" width="1600" height="1000" alt="The storefront" className="hero-background" />
      <div className="hero-overlay" aria-hidden="true" />
      <h1 className="hero-title">Welcome to Cat Care</h1>
      <p className="lead">
        We're proud to be part of your area, and we treat every customer like a
        neighbor.
      </p>
      <a href="#" className="btn">Get in touch</a>
      <a href="#" className="btn btn-outline">Get in touch</a>
      <div className="image-missing rounded-media"><span className="sr-only">Image unavailable</span></div>
    </section>
  );
}
`;

const SERVICES = `const items = [{ title: 'Pet sitting', body: "Daily visits while you're away." }];
export default function Services() {
  return <section data-section-id="services">{items.map((item) => <h3 key={item.title}>{item.title}</h3>)}</section>;
}
`;

describe('applyContentEdit', () => {
  it('replaces JSX text, including text wrapped across lines and apostrophes', () => {
    const heading = applyContentEdit(HERO, 'hero', {
      kind: 'text',
      before: 'Welcome to Cat Care',
      after: 'Happy cats, <calm> owners',
      occurrence: 0,
    });
    expect(heading).toContain('>Happy cats, &lt;calm&gt; owners</h1>');
    const lead = applyContentEdit(HERO, 'hero', {
      kind: 'text',
      before: "We're proud to be part of your area, and we treat every customer like a neighbor.",
      after: 'Local and loved.',
      occurrence: 0,
    });
    expect(lead).toMatch(/<p className="lead">\s*Local and loved\.\s*<\/p>/);
  });

  it('picks the right one of two identical buttons', () => {
    const out = applyContentEdit(HERO, 'hero', {
      kind: 'text',
      before: 'Get in touch',
      after: 'Book a visit',
      occurrence: 1,
    });
    expect(out).toContain('className="btn">Get in touch</a>');
    expect(out).toContain('btn-outline">Book a visit</a>');
  });

  it('never matches words inside an alt attribute or a longer sentence', () => {
    expect(() =>
      applyContentEdit(HERO, 'hero', {
        kind: 'text',
        before: 'The storefront',
        after: 'x',
        occurrence: 0,
      }),
    ).toThrow(/Couldn't find this text/);
    expect(() =>
      applyContentEdit(HERO, 'hero', {
        kind: 'text',
        before: 'Cat Care',
        after: 'x',
        occurrence: 0,
      }),
    ).toThrow(/Couldn't find this text/);
  });

  it('edits text kept in a data array', () => {
    const out = applyContentEdit(SERVICES, 'services', {
      kind: 'text',
      before: "Daily visits while you're away.",
      after: 'Visits "every" day',
      occurrence: 0,
    });
    expect(out).toContain(`body: "Visits \\"every\\" day"`);
  });

  it('changes a link target by occurrence', () => {
    const out = applyContentEdit(HERO, 'hero', {
      kind: 'link',
      before: '#',
      after: '/contact',
      occurrence: 1,
    });
    expect(out).toContain('<a href="#" className="btn">');
    expect(out).toContain('<a href="/contact" className="btn btn-outline">');
  });

  it('swaps an image and fills an empty image placeholder', () => {
    const image = {
      src: 'https://cdn.test/new.webp',
      alt: 'A happy cat',
      width: 1200,
      height: 800,
    };
    const swapped = applyContentEdit(HERO, 'hero', {
      kind: 'image',
      before: 'https://cdn.test/a.webp',
      occurrence: 0,
      ...image,
    });
    expect(swapped).toContain(
      '<img src="https://cdn.test/new.webp" alt="A happy cat" width={1200} height={800} className="hero-background" />',
    );
    expect(swapped).not.toContain('srcSet');
    const filled = applyContentEdit(HERO, 'hero', {
      kind: 'image',
      before: null,
      occurrence: 0,
      ...image,
    });
    expect(filled).not.toContain('image-missing');
    expect(filled).toContain('className="rounded-media" loading="lazy" />');
  });

  it('tints a photo section instead of hiding a background under it, and sets spacing', () => {
    const out = applyContentEdit(HERO, 'hero', {
      kind: 'section-style',
      background: '#ffe4e6',
      spacing: 'roomy',
    });
    expect(out).toContain(`'--overlay': '#ffe4e6'`);
    expect(out).toContain(`paddingBlock: 'calc(var(--space-section) * 1.5)'`);
  });
});

const APP_HEADER = `const tabs = [{ to: '/browse', label: 'Browse' }];
export default function AppHeader() {
  return <header className="app-header">{tabs.map((t) => <a key={t.to} href={t.to}>{t.label}</a>)}</header>;
}
`;

const MATCHES = `export default function Matches() {
  return <div className="app-shell"><h1>Matches</h1></div>;
}
`;

/** CLEAN-APPS-PLAN CL5: app screens have no sections; a tap there belongs to a region named after its file. */
describe('applyContentOps on a region', () => {
  const files = new Map([
    ['src/components/AppHeader.tsx', APP_HEADER],
    ['src/pages/Matches.tsx', MATCHES],
  ]);

  it('edits the file that wrote the tapped element, text kept in a list too', () => {
    const changed = applyContentOps(files, 'region:app-header', [
      {
        kind: 'text',
        before: 'Browse',
        after: 'Discover',
        occurrence: 0,
        source: 'src/components/AppHeader.tsx:3:62',
      },
    ]);
    expect(changed.get('src/components/AppHeader.tsx')).toContain("label: 'Discover'");
  });

  it("uses the file the region is named after when the element wasn't stamped", () => {
    const changed = applyContentOps(files, 'region:matches', [
      { kind: 'text', before: 'Matches', after: 'Your matches', occurrence: 0 },
    ]);
    expect(changed.get('src/pages/Matches.tsx')).toContain('<h1>Your matches</h1>');
  });

  it("says plainly when the text isn't in the code (the app's data, the platform's screens)", () => {
    expect(() =>
      applyContentOps(files, 'region:matches', [
        { kind: 'text', before: 'Ava', after: 'Eve', occurrence: 0 },
      ]),
    ).toThrow(/ask the AI/i);
    expect(() =>
      applyContentOps(files, 'app-signin', [
        { kind: 'text', before: 'Sign in', after: 'Log in', occurrence: 0 },
      ]),
    ).toThrow(/isn't written in your project's code/);
  });
});
