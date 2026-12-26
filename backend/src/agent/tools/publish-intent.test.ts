import { describe, expect, it } from 'vitest';
import { hasExplicitPublishIntent } from './approval-policy';

describe('hasExplicitPublishIntent', () => {
  it.each([
    'publish',
    'Publish!!',
    'publish it',
    'Publish it now please',
    'ok publish',
    'Ok, publish it.',
    'yes publish my site',
    'Looks good, publish it',
    'It looks great. Publish!',
    'please publish the website',
    'pls publish it',
    'plz pubish it',
    'Can you publish it?',
    'Could you please publish my new site today?',
    'Would you make it live?',
    'go live',
    "Let's go live now",
    'Go ahead and publish',
    'Go ahead and make the site live',
    'make it live now',
    'make my website live',
    'put it online',
    'Put my site up',
    'launch it',
    'take it live',
    'I want to publish it',
    "I'd like you to publish my site",
    "I'm ready to go live",
    'Make the header blue and publish it',
    'Put our Monday hours on the page, then publish it.',
    'Change the phone number to 555 0100. Then publish the changes',
    'Republish it',
    "Once you're done, publish it",
    'Publish it when you are done',
    'What a nice page! Publish it',
    'Publish my site to my domain',
    'yes, publish it — thanks',
    'Use the photo which I sent and publish it',
  ])('is a command: %s', (text) => {
    expect(hasExplicitPublishIntent([text])).toBe(true);
  });

  it.each([
    'How do I publish my site?',
    'Show me how to edit and publish it',
    'how can i edit and publish it',
    'What happens when I publish it?',
    'I want to look at it before we publish',
    'Before you publish it, fix the phone number',
    'We will publish it next week',
    'Publish it tomorrow',
    'Publish it once I have checked the prices',
    "Once I've checked it, publish it",
    "I'll check it and publish it myself",
    'Why did it say publish failed?',
    'The publish button is missing',
    'publish button does nothing',
    "Don't publish it",
    "Don't publish it yet, make the header blue",
    'Publish it. Wait, not yet',
    'Should I publish it?',
    'Can I publish it?',
    'Is it ready to publish?',
    'Publish it?',
    'Add a button that says "Publish it"',
    'The page says “go live now”, remove that',
    'Add a go live date to the page',
    'Add a section about our book launch',
    'We publish a magazine for gardeners',
    'I run a small company that helps people go live online',
    'When can I go live?',
    'Make the live music page nicer',
    'Thanks!',
  ])('is not one: %s', (text) => {
    expect(hasExplicitPublishIntent([text])).toBe(false);
  });

  it('counts a command among several messages', () => {
    expect(hasExplicitPublishIntent(['Make it blue', 'publish it'])).toBe(true);
  });
});
