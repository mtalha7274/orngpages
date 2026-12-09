import { describe, expect, it } from 'vitest';
import {
  asksForFeature,
  asksForNewPageOrSection,
  buildAction,
  FOLLOW_UP_RE,
  isConfirmation,
  laneByRules,
  looksMultiPart,
  parseLane,
  parseRoute,
} from './lanes';

describe('laneByRules (AI-COST-PLAN Q2.1)', () => {
  it.each([
    ['Give me the best looking website, the current one is not looking good', false, 'build'],
    ['Completely update the design of this website', false, 'build'],
    ["I don't like the design", false, 'build'],
    ['Add a new page for pricing', false, 'build'],
    ['Add an About Us page about our family business', false, 'build'],
    ['Add a pricing section: weekly cleaning $120/month', false, 'build'],
    ['make it look more modern', false, 'build'],
    ['Change the background colour to blue', true, 'quick'],
    ['Fix the typo in the headline', false, 'quick'],
    ['This section should have a background image', true, 'quick'],
    ['Publish my site', false, 'ask'],
    ["The contact form button should say 'Get my free quote'", false, 'quick'],
    ['What is my domain status?', false, 'ask'],
    ["Update my site's phone number to 555 0100", false, 'quick'],
    ['Change the style of this button', true, 'quick'],
    ['Change the overall style of the site', false, 'build'],
    // CHAT-RELIABILITY-PLAN R3.1: a broken or empty site needs the build tools, not the read-only ask lane.
    ["There's no component, i am just seeing the blank page", false, 'build'],
    ['Why is my page empty?', false, 'build'],
    ['The sections are not showing', false, 'build'],
    ["My domain isn't working", false, 'ask'],
    ['This image is missing', true, 'quick'],
    // R2.4: the visual check runs in the build lane.
    ['How does my site look on mobile?', false, 'build'],
  ] as const)('%s → %s', (text, pointed, lane) => {
    expect(laneByRules({ text, pointed })).toBe(lane);
  });

  it('leaves unclear messages to the classifier', () => {
    expect(
      laneByRules({ text: 'We are a family business since 1990 in Leeds', pointed: false }),
    ).toBeNull();
  });

  it('reads the classifier answer leniently', () => {
    expect(parseLane(' Build.')).toBe('build');
    expect(parseLane('maybe')).toBeNull();
  });
});

describe('buildAction (PRICING-PLAN P2.6)', () => {
  it('prices whole-site work as a redesign and anything narrower as a section or page', () => {
    expect(buildAction({ text: 'Redesign my whole website', pointed: false })).toBe('redesign');
    expect(buildAction({ text: "I don't like the design", pointed: false })).toBe('redesign');
    expect(buildAction({ text: 'Add a pricing section', pointed: false })).toBe('section');
    expect(buildAction({ text: 'Add a new about page', pointed: false })).toBe('section');
    expect(buildAction({ text: 'Redesign this', pointed: true })).toBe('section');
    expect(buildAction({ text: 'Make the hero look better', pointed: false })).toBe('section');
  });
});

const lane = (text: string) => laneByRules({ text, pointed: false });

describe('price questions (PRICING-PLAN P5.4)', () => {
  it('routes questions about prices to the ask lane, even when they name a redesign', () => {
    expect(lane('How much does a full redesign cost?')).toBe('ask');
    expect(lane('What happens if I run out of credits?')).toBe('ask');
    expect(lane('Why was I charged 5 credits?')).toBe('ask');
    expect(lane('Add a pricing section')).toBe('build');
    expect(lane('Redesign my website')).toBe('build');
  });
});

describe('isConfirmation', () => {
  it.each([
    'yes',
    'Yes!',
    'ok do it',
    'yes please',
    'sure, go ahead',
    'try again',
    'Yeah, sounds good',
  ])('"%s" answers the last offer', (text) => {
    expect(isConfirmation(text)).toBe(true);
  });

  it.each([
    'yes, but make the header blue',
    'no',
    'ok what about the prices?',
    'Make it a general recipe site',
  ])('"%s" is routed on its own', (text) => {
    expect(isConfirmation(text)).toBe(false);
  });
});

describe('new pages and sections (FOLLOW-THROUGH-PLAN T3.1)', () => {
  it.each([
    'Moreover add privacy policy and terms of use pages',
    'add a privacy policy',
    'Can you create terms and conditions for the site',
    'Add a new page for pricing',
    'I need two more pages: gallery and careers',
    'add an FAQ section',
  ])('"%s" needs the build lane', (text) => {
    expect(asksForNewPageOrSection(text)).toBe(true);
    expect(lane(text)).toBe('build');
  });

  it.each([
    'add my phone to the contact page',
    'add our email on the about page',
    'make the about page shorter',
    'make the contact section blue',
    'Change the about text',
  ])('"%s" is a quick edit, not a new page', (text) => {
    expect(asksForNewPageOrSection(text)).toBe(false);
    expect(lane(text)).not.toBe('build');
  });
});

describe('follow-ups and multi-part messages (T3.2, T2.1)', () => {
  it.each([
    "Why didn't you add privacy policy and terms of use pages",
    'you forgot the terms page',
    'still no privacy page',
    'where is the pricing page?',
  ])('"%s" is a follow-up', (text) => {
    expect(FOLLOW_UP_RE.test(text)).toBe(true);
  });

  it('spots messages with several requests, but not one request with "and"', () => {
    expect(
      looksMultiPart(
        'The support email is "support@pocketmicros.com", can you change the theme of the app. Moreover add privacy policy and terms of use pages.',
      ),
    ).toBe(true);
    expect(looksMultiPart('Change the phone number. Also make the hero darker.')).toBe(true);
    expect(looksMultiPart('change the phone number and make the hero background white')).toBe(
      false,
    );
  });
});

describe('parseRoute (CHAT-BUILDER-PLAN Y2.1)', () => {
  it('takes the biggest lane any request needs', () => {
    const routed = parseRoute(
      'Sure: {"requests":[{"title":"support email","lane":"quick"},{"title":"privacy policy page","lane":"build"}]}',
    );
    expect(routed?.lane).toBe('build');
    expect(routed?.requests.map((item) => item.title)).toEqual([
      'support email',
      'privacy policy page',
    ]);
  });

  it('reads "nothing asked" as a reply (ask), not a failure', () => {
    expect(parseRoute('{"requests":[]}')).toEqual({ lane: 'ask', requests: [] });
  });

  it('falls back to a bare lane word, and to null', () => {
    expect(parseRoute('quick')).toEqual({ lane: 'quick', requests: [] });
    expect(parseRoute('{"requests":[{"title":"x","lane":"nope"}]}')).toBeNull();
    expect(parseRoute('no idea')).toBeNull();
  });
});

describe('asksForFeature (EN15: the requirement call only on feature words)', () => {
  it.each([
    'Add an online store',
    'Let customers book appointments online',
    'I want members to sign in',
    'Add a database for my listings',
    // Behavior no feature list names (the unfamiliar follow-up the requirement guard exists for).
    'Send SMS alerts to customers',
    'Remind people the day before their visit',
    'Let staff export a weekly report',
  ])('assesses "%s"', (text) => {
    expect(asksForFeature(text)).toBe(true);
  });

  it.each([
    'Make the button green',
    'Change the headline to Fresh bread daily',
    'Use a bigger font',
    'Change the text under the photo',
    'Move the testimonials above the footer',
  ])('skips "%s"', (text) => {
    expect(asksForFeature(text)).toBe(false);
  });
});
