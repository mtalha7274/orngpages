import { describe, expect, it } from 'vitest';
import { isOwnSiteCandidate, OWN_SITE_RE } from '../chat/tools/import-site.tool';
import {
  extractFacts,
  originalImageUrl,
  pageMarkdown,
  rankPages,
  readPage,
  sitemapLocations,
  socialNetworkOf,
} from './site-reader';

const HOME = 'https://www.bluelagoonpools.com/';

const html = `<!doctype html><html><head><title>Blue Lagoon Pools | Austin</title>
<meta name="description" content="Weekly pool cleaning in Austin">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[
  {"@type":"WebSite","name":"Blue Lagoon"},
  {"@type":["LocalBusiness","HomeAndConstructionBusiness"],"name":"Blue Lagoon Pools","telephone":"+1 512-555-0142",
   "address":{"@type":"PostalAddress","streetAddress":"12 Main St","addressLocality":"Austin","addressRegion":"TX","postalCode":"78701","addressCountry":"US"},
   "openingHoursSpecification":[{"dayOfWeek":["Monday","Tuesday"],"opens":"08:00","closes":"17:00"},{"dayOfWeek":"https://schema.org/Sunday","opens":"00:00","closes":"00:00"}],
   "sameAs":["https://www.instagram.com/bluelagoonpools","https://www.facebook.com/sharer/sharer.php?u=x"]}]}</script>
</head><body>
<header><nav><a href="/about-us">About us</a><a href="/services">Services</a><a href="/blog/tag/pools">Tag</a></nav></header>
<main><h1>Crystal clear pools</h1><p>Weekly cleaning   and repairs.</p>
<img src="https://static.wixstatic.com/media/abc_123.jpg/v1/fill/w_640,h_480/pool.jpg" alt="A clean pool">
<img src="/wp-content/uploads/2024/05/team-300x200.jpg" alt="Our team">
<img src="/icons/icon-star.png" alt=""><img src="/pixel.gif" width="1" height="1">
<h2>Pricing</h2><ul><li>Weekly: $120</li><li>Repair visit: $90</li></ul></main>
<footer><a href="tel:+15125550142">Call</a><a href="mailto:hello@bluelagoonpools.com">Email</a>
<a href="https://www.facebook.com/bluelagoonpools">Facebook</a>Footer text never counts</footer>
</body></html>`;

describe('readPage (SITE-IMPORT-PLAN I1.4, I1.8)', () => {
  const page = readPage(html, HOME);

  it('reads the text as heading blocks, leaving out site chrome', () => {
    expect(page.blocks.map((block) => block.heading)).toEqual(['Crystal clear pools', 'Pricing']);
    expect(page.blocks[0]!.text).toBe('Weekly cleaning and repairs.');
    expect(page.blocks[1]!.text).toContain('Weekly: $120');
    expect(pageMarkdown(page)).not.toContain('Footer text');
  });

  it('keeps photos with their block, upgraded to the original, without icons or pixels', () => {
    expect(page.blocks[0]!.images.map((image) => image.url)).toEqual([
      'https://static.wixstatic.com/media/abc_123.jpg',
      'https://www.bluelagoonpools.com/wp-content/uploads/2024/05/team.jpg',
    ]);
    expect(pageMarkdown(page)).toContain('[photo: A clean pool]');
  });

  it('collects contact links from the footer', () => {
    expect(page.telLinks).toEqual(['+15125550142']);
    expect(page.mailLinks).toEqual(['hello@bluelagoonpools.com']);
  });
});

describe('extractFacts (I1.3)', () => {
  it('trusts JSON-LD first, then links, and skips share buttons', () => {
    const facts = extractFacts([readPage(html, HOME)], HOME);
    expect(facts.name).toBe('Blue Lagoon Pools');
    expect(facts.phone).toBe('+1 512-555-0142');
    expect(facts.sources.phone).toBe('json-ld');
    expect(facts.email).toBe('hello@bluelagoonpools.com');
    expect(facts.sources.email).toBe('link');
    expect(facts.address).toMatchObject({ line1: '12 Main St', city: 'Austin', country: 'US' });
    expect(facts.hours).toEqual([
      { day: 'mon', open: '08:00', close: '17:00', closed: false },
      { day: 'tue', open: '08:00', close: '17:00', closed: false },
      { day: 'sun', closed: true },
    ]);
    expect(facts.socials).toEqual({
      instagram: 'https://www.instagram.com/bluelagoonpools',
      facebook: 'https://www.facebook.com/bluelagoonpools',
    });
  });

  it('finds a phone written only as text', () => {
    const page = readPage('<body><p>Call us on (512) 555-0199 today</p></body>', HOME);
    expect(extractFacts([page], HOME).phone).toBe('+1 512 555 0199');
  });

  it('reads the short openingHours form', () => {
    const ld = '{"@type":"Restaurant","name":"Cafe","openingHours":"Mo-Fr 09:00-17:00"}';
    const page = readPage(`<script type="application/ld+json">${ld}</script>`, HOME);
    expect(extractFacts([page], HOME).hours.map((hours) => hours.day)).toEqual([
      'mon',
      'tue',
      'wed',
      'thu',
      'fri',
    ]);
  });
});

describe('page discovery (I1.2)', () => {
  it('ranks useful pages on the same site and skips the rest', () => {
    const ranked = rankPages(HOME, [
      { href: 'https://bluelagoonpools.com/services', text: 'Services' },
      { href: 'https://www.bluelagoonpools.com/about-us/', text: 'About' },
      { href: 'https://www.bluelagoonpools.com/blog/tag/pools', text: 'Tag' },
      { href: 'https://www.bluelagoonpools.com/privacy', text: 'Privacy' },
      { href: 'https://other.com/services', text: 'Services' },
      { href: 'https://www.bluelagoonpools.com/', text: 'Home' },
    ]);
    expect(ranked).toEqual([
      'https://bluelagoonpools.com/services',
      'https://www.bluelagoonpools.com/about-us',
    ]);
  });

  it('reads sitemaps and sitemap indexes', () => {
    expect(
      sitemapLocations('<urlset><url><loc>https://a.com/x</loc></url></urlset>').pages,
    ).toEqual(['https://a.com/x']);
    expect(
      sitemapLocations(
        '<sitemapindex><sitemap><loc>https://a.com/page-sitemap.xml</loc></sitemap></sitemapindex>',
      ).sitemaps,
    ).toEqual(['https://a.com/page-sitemap.xml']);
  });
});

describe('links and images', () => {
  it('upgrades builder images to the original file', () => {
    expect(
      originalImageUrl('https://images.squarespace-cdn.com/content/v1/a/b.jpg?format=300w'),
    ).toBe('https://images.squarespace-cdn.com/content/v1/a/b.jpg?format=2500w');
    expect(originalImageUrl('https://example.com/photo.jpg')).toBeNull();
  });

  it('tells profiles from share buttons', () => {
    expect(socialNetworkOf('https://x.com/intent/tweet?text=hi')).toBeNull();
    expect(socialNetworkOf('https://www.yelp.com/biz/blue-lagoon')).toBe('yelp');
    expect(socialNetworkOf('https://www.google.com/search?q=x')).toBeNull();
  });

  it('imports only a link the owner calls their own site (I4.1)', () => {
    expect(OWN_SITE_RE.test('Here is my website bluelagoonpools.com, make it better')).toBe(true);
    expect(OWN_SITE_RE.test('Please rebuild our site')).toBe(true);
    expect(OWN_SITE_RE.test('I run a bakery, I like the style of apple.com')).toBe(false);
    expect(isOwnSiteCandidate('https://www.instagram.com/bluelagoon')).toBe(false);
    expect(isOwnSiteCandidate('https://bluelagoonpools.com')).toBe(true);
  });
});
