import { EMBED_FRAME_ORIGINS } from '@repo/shared/app';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KitContext, type KitContextValue } from './context';
import {
  BookingEmbed,
  bookingSource,
  InstagramEmbed,
  instagramEmbedSrc,
  MapEmbed,
  mapEmbedSrc,
  parseLink,
  ReviewsLink,
  reviewsTarget,
  VideoEmbed,
  videoSource,
} from './embeds';

const origin = (src: string) => /^https:\/\/[^/?#]+/.exec(src)![0];

describe('parseLink (BUILDER-ENHANCEMENTS EN8)', () => {
  it.each([
    'http://youtu.be/dQw4w9WgXcQ',
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://user:pass@www.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com:8443/watch?v=dQw4w9WgXcQ',
    'https://www.you tube.com/',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ"onload="x',
    'https://127.0.0.1/',
    'https://evil.com\\@www.youtube.com/',
    'https://www.youtube.com/%E0%A4%A',
    '',
  ])('refuses %j', (input) => {
    expect(parseLink(input)).toBeNull();
  });

  it('reads https links and links without a scheme', () => {
    expect(parseLink('www.youtube.com/watch?v=abc&t=1')).toEqual({
      host: 'www.youtube.com',
      path: ['watch'],
      params: new Map([
        ['v', 'abc'],
        ['t', '1'],
      ]),
    });
    expect(parseLink('HTTPS://Calendly.com/a/b#x')?.host).toBe('calendly.com');
  });
});

describe('videoSource', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ?rel=0'],
    ['https://youtu.be/dQw4w9WgXcQ?si=abc&t=90', 'dQw4w9WgXcQ?rel=0&start=90'],
    ['youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s', 'dQw4w9WgXcQ?rel=0&start=90'],
    ['https://m.youtube.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ?rel=0'],
    ['https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ', 'dQw4w9WgXcQ?rel=0'],
    ['dQw4w9WgXcQ', 'dQw4w9WgXcQ?rel=0'],
  ])('%s plays from youtube-nocookie', (input, tail) => {
    expect(videoSource(input)?.src).toBe(`https://www.youtube-nocookie.com/embed/${tail}`);
  });

  it('shows Shorts upright', () => {
    expect(videoSource('https://www.youtube.com/shorts/dQw4w9WgXcQ')?.vertical).toBe(true);
  });

  it.each([
    ['https://vimeo.com/76979871', '76979871?dnt=1'],
    ['https://vimeo.com/76979871/abc123def0', '76979871?dnt=1&h=abc123def0'],
    ['https://player.vimeo.com/video/76979871?h=abc123def0', '76979871?dnt=1&h=abc123def0'],
    ['https://vimeo.com/channels/staffpicks/76979871', '76979871?dnt=1'],
    ['76979871', '76979871?dnt=1'],
  ])('%s plays from player.vimeo.com without tracking', (input, tail) => {
    expect(videoSource(input)?.src).toBe(`https://player.vimeo.com/video/${tail}`);
  });

  it.each([
    'https://www.youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
    'https://evil.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ/../x',
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/@channel',
    'https://vimeo.com/about',
    'not a video',
  ])('refuses %s', (input) => {
    expect(videoSource(input)).toBeNull();
  });
});

describe('bookingSource', () => {
  it('frames Calendly inline and Cal.com booking pages', () => {
    expect(bookingSource('https://calendly.com/rose-bakery/30min?month=2026-11')).toEqual({
      provider: 'calendly',
      src: 'https://calendly.com/rose-bakery/30min?embed_type=Inline&hide_gdpr_banner=1',
    });
    expect(bookingSource('cal.com/rose/intro')?.src).toBe('https://cal.com/rose/intro');
    expect(bookingSource('https://app.cal.com/team/acme/intro')?.src).toBe(
      'https://app.cal.com/team/acme/intro',
    );
  });

  it.each([
    'https://calendly.com',
    'https://calendly.com.evil.com/a',
    'https://evil.com/calendly.com/a',
    'https://calendly.com/a/b/c/d',
    'https://calendly.com/a%2F..%2Fb',
    'https://cal.com/a/<b>',
  ])('refuses %s', (input) => {
    expect(bookingSource(input)).toBeNull();
  });
});

describe('instagramEmbedSrc', () => {
  it('frames one post or reel from its /embed/ page', () => {
    expect(instagramEmbedSrc('https://www.instagram.com/p/C1a2B3c4D5e/?igsh=x')).toBe(
      'https://www.instagram.com/p/C1a2B3c4D5e/embed/',
    );
    expect(instagramEmbedSrc('instagram.com/rosebakery/reel/C1a2B3c4D5e')).toBe(
      'https://www.instagram.com/reel/C1a2B3c4D5e/embed/',
    );
  });

  it.each([
    'https://www.instagram.com/rosebakery/',
    'https://www.instagram.com/p/',
    'https://instagram.evil.com/p/C1a2B3c4D5e/',
  ])('refuses %s', (input) => {
    expect(instagramEmbedSrc(input)).toBeNull();
  });
});

describe('mapEmbedSrc', () => {
  it('maps an address, a place link or an embed link', () => {
    expect(mapEmbedSrc({ query: '12 High St, Leeds' })).toBe(
      'https://www.google.com/maps?q=12%20High%20St%2C%20Leeds&output=embed',
    );
    expect(
      mapEmbedSrc({ url: 'https://www.google.com/maps/place/Rose+Bakery/@53.8,-1.5,17z' }),
    ).toBe('https://www.google.com/maps?q=Rose%20Bakery&output=embed');
    expect(mapEmbedSrc({ url: 'https://www.google.com/maps/embed?pb=!1m18!1m12!3d53.8' })).toBe(
      'https://www.google.com/maps/embed?pb=!1m18!1m12!3d53.8',
    );
  });

  it.each([
    { query: ' ' },
    { query: 'x'.repeat(201) },
    { url: 'https://evil.com/maps/embed?pb=!1m18' },
    { url: 'https://www.google.com/search?q=x' },
    { url: 'https://www.google.com/maps/embed?pb=<script>' },
  ])('refuses %j', (input) => {
    expect(mapEmbedSrc(input)).toBeNull();
  });
});

describe('reviewsTarget', () => {
  it.each([
    ['https://g.page/r/abc123/review', 'Google'],
    ['https://www.google.com/maps/place/Rose+Bakery/@53.8,-1.5,17z', 'Google'],
    ['https://uk.trustpilot.com/review/rosebakery.co.uk', 'Trustpilot'],
    ['https://www.yelp.co.uk/biz/rose-bakery-leeds', 'Yelp'],
    ['https://www.tripadvisor.co.uk/Restaurant_Review-g1-d2', 'Tripadvisor'],
  ])('%s is a %s reviews link', (url, provider) => {
    expect(reviewsTarget({ url })?.provider).toBe(provider);
  });

  it('finds the Google listing by name and town', () => {
    expect(reviewsTarget({ query: 'Rose Bakery Leeds' })?.href).toBe(
      'https://www.google.com/maps/search/?api=1&query=Rose%20Bakery%20Leeds',
    );
  });

  it.each([
    'https://evil.com/reviews',
    'https://www.google.com/url?q=https://evil.com',
    'javascript:x',
  ])('refuses %s', (url) => {
    expect(reviewsTarget({ url })).toBeNull();
  });
});

describe('the frames stay on the hosts in the sites CSP', () => {
  it('every embed address is on an EMBED_FRAME_ORIGINS host', () => {
    const sources = [
      mapEmbedSrc({ query: 'Leeds' })!,
      mapEmbedSrc({ url: 'https://maps.google.co.uk/maps/embed?pb=!1m2' })!,
      videoSource('https://youtu.be/dQw4w9WgXcQ')!.src,
      videoSource('https://vimeo.com/76979871')!.src,
      bookingSource('https://www.calendly.com/a')!.src,
      bookingSource('https://www.cal.com/a')!.src,
      bookingSource('https://app.cal.com/a')!.src,
      instagramEmbedSrc('https://m.instagram.com/p/C1a2B3c4D5e/')!,
    ];
    for (const src of sources) {
      expect(EMBED_FRAME_ORIGINS).toContain(origin(src));
    }
  });
});

function site(mode: KitContextValue['mode'], children: ReactNode): string {
  const value: KitContextValue = {
    mode,
    path: '/',
    manifest: { name: 'Rose Bakery', pages: [] } as unknown as KitContextValue['manifest'],
    year: 2026,
    formEndpoint: '/_forms/contact',
  };
  return renderToStaticMarkup(<KitContext value={value}>{children}</KitContext>);
}

describe('rendering', () => {
  it('renders a lazy, titled, sandboxed frame', () => {
    const html = site('static', <VideoEmbed url="https://youtu.be/dQw4w9WgXcQ" className="mt-8" />);
    expect(html).toContain('src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('title="YouTube video"');
    expect(html).toContain('referrerPolicy="strict-origin-when-cross-origin"');
    expect(html).toContain('sandbox="allow-scripts allow-same-origin');
    expect(html).toContain('class="mt-8"');
  });

  it('renders the usage lines the agent is shown', () => {
    const html = site(
      'static',
      <>
        <MapEmbed query="12 High St, Leeds" />
        <BookingEmbed url="https://calendly.com/name/30min" />
        <InstagramEmbed url="https://www.instagram.com/p/C1a2B3c4D5e/" />
        <ReviewsLink url="https://g.page/r/name/review" />
      </>,
    );
    expect(html.match(/<iframe/g)).toHaveLength(3);
    expect(html).toContain('title="Map of 12 High St, Leeds"');
    expect(html).toContain('Read our reviews on Google');
    expect(html).toContain('rel="noopener noreferrer"');
  });

  it('renders nothing live for a link it cannot use, and a note in the preview', () => {
    const bad = <VideoEmbed url="https://evil.com/video.mp4" />;
    expect(site('static', bad)).toBe('');
    expect(site('preview', bad)).toContain('Video: use a YouTube or Vimeo link.');
  });
});
