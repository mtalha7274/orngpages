import { describe, expect, it } from 'vitest';
import { typeCheckSite } from './build/type-check';
import { ASSISTANT_FACT, legalPageExamples, PLATFORM_FACTS } from './legal-page';
import { sitePlaceholders } from './placeholders';

describe('legalPageExamples (FOLLOW-THROUGH-PLAN T5)', () => {
  it('gives privacy and terms pages that type-check, even with an awkward business name', async () => {
    const { examples } = legalPageExamples({
      businessName: 'Bob {&} <Sons>',
      email: 'hi@bob.example',
      socials: {},
    });
    expect(examples.map((example) => example.variant)).toEqual(['privacy', 'terms']);
    const files = new Map(
      examples.map((example) => [`src/sections/Legal${example.variant}.tsx`, example.code]),
    );
    const check = await typeCheckSite(files);
    expect([...check.errors, ...check.warnings]).toEqual([]);
    expect(examples[0]!.code).toContain('"hi@bob.example"');
  }, 30_000);

  it('marks what only the owner knows, so the dashboard lists it', () => {
    const { examples } = legalPageExamples({ businessName: 'Blue Lagoon Pools', socials: {} });
    const files = new Map([['src/sections/PrivacyPolicy.tsx', examples[0]!.code]]);
    // No email: the contact line is a placeholder too.
    expect(sitePlaceholders(files)[0]?.count).toBe(3);
  });

  it('mentions the chat only on a site that has the chat assistant (ORNGBOT-PLAN OB10.5)', async () => {
    const settings = { businessName: 'Blue Lagoon Pools', email: 'hi@blue.example', socials: {} };
    const without = legalPageExamples(settings);
    expect(without.platformFacts).toBe(PLATFORM_FACTS);
    expect(without.examples[0]!.code).not.toContain('chat');
    const withChat = legalPageExamples(settings, { assistant: true });
    expect(withChat.platformFacts).toBe(`${PLATFORM_FACTS}\n${ASSISTANT_FACT}`);
    expect(withChat.examples[0]!.code).toContain('The chat on this site');
    expect(withChat.examples[1]!.code).toBe(without.examples[1]!.code);
    const files = new Map([['src/sections/PrivacyPolicy.tsx', withChat.examples[0]!.code]]);
    const check = await typeCheckSite(files);
    expect([...check.errors, ...check.warnings]).toEqual([]);
  }, 30_000);
});
