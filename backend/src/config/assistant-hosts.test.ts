import { describe, expect, it } from 'vitest';
import { assistantWidgetHost, remoteChatbotUrl } from './assistant-hosts';

describe('assistant hosts (ORNGBOT-REBRAND-PLAN BR1.4, BR1.5)', () => {
  it("puts the popup on the bot product's own host when set, else under ROOT_DOMAIN", () => {
    expect(
      assistantWidgetHost(
        { ASSISTANT_WIDGET_HOST: 'widget.kybot.dev', ASSISTANT_WIDGET_LABEL: 'widget' },
        'orng.site',
      ),
    ).toBe('widget.kybot.dev');
    expect(assistantWidgetHost({ ASSISTANT_WIDGET_LABEL: 'widget' }, 'example.com')).toBe(
      'widget.example.com',
    );
  });

  it('reads CHATBOT_URL, then its old name, without a trailing slash', () => {
    expect(remoteChatbotUrl({ CHATBOT_URL: 'https://kybot.dev/' })).toBe('https://kybot.dev');
    expect(
      remoteChatbotUrl({
        CHATBOT_URL: 'https://kybot.dev',
        ORNGBOT_URL: 'https://bot.orngpages.com',
      }),
    ).toBe('https://kybot.dev');
    expect(remoteChatbotUrl({ ORNGBOT_URL: 'https://bot.orngpages.com' })).toBe(
      'https://bot.orngpages.com',
    );
    expect(remoteChatbotUrl({})).toBeNull();
  });
});
