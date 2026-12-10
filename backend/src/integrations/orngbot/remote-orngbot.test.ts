import { describe, expect, it } from 'vitest';
import { siteHosts, widgetOf } from './orngbot-integration.service';

describe("another server's OrngBot (OPEN-SOURCE-PLAN OS0.7)", () => {
  it('loads the popup from the bot’s embed line, with its widget and logo hosts', () => {
    expect(
      widgetOf({
        scriptTag:
          '<script src="https://widget.orng.site/_bot/v1.js" data-bot="b_7KQ2M9xxab" async></script>',
        logoUrl: 'https://api.orngpages.com/api/v1/assistant/logo/b_7KQ2M9xxab?v=2',
      }),
    ).toEqual({
      script: 'https://widget.orng.site/_bot/v1.js',
      origins: ['https://widget.orng.site', 'https://api.orngpages.com'],
    });
  });

  it('keeps only one origin without a logo, and nothing for a script that is not https', () => {
    expect(
      widgetOf({ scriptTag: '<script src="https://w.test/_bot/v1.js"></script>', logoUrl: null })
        ?.origins,
    ).toEqual(['https://w.test']);
    expect(
      widgetOf({ scriptTag: '<script src="http://w.test/_bot/v1.js"></script>', logoUrl: null }),
    ).toBeNull();
    expect(widgetOf({ scriptTag: '', logoUrl: null })).toBeNull();
  });

  it('lists the site’s own host and its custom domain', () => {
    expect(siteHosts({ slug: 'petal', customDomain: null }, 'orngpages.localhost')).toEqual([
      'petal.orngpages.localhost',
    ]);
    expect(siteHosts({ slug: 'petal', customDomain: 'Petal.example' }, 'sites.test')).toEqual([
      'petal.sites.test',
      'petal.example',
    ]);
  });
});
