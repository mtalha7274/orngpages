import { describe, expect, it } from 'vitest';
import { rulesOrRouter } from '../runner/lanes';
import { loadRoutingSet } from './routing-set';

describe('routing set (CHAT-BUILDER-PLAN Y1.6)', () => {
  const messages = loadRoutingSet();

  it('has about 100 labelled messages', () => {
    expect(messages.length).toBeGreaterThanOrEqual(90);
  });

  // Free: the word rules decide without a model call, so whenever they're sure they must be right. The router's
  // share is measured by `ai:route-eval` (paid).
  it('the word rules agree with the label whenever they decide alone', () => {
    const wrong = messages.flatMap((message) => {
      const got = rulesOrRouter({ text: message.text, pointed: Boolean(message.pointed) });
      return got !== 'router' && got !== message.lane
        ? [`${got} (want ${message.lane}): ${message.text}`]
        : [];
    });
    expect(wrong).toEqual([]);
  });
});
