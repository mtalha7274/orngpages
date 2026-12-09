import { describe, expect, it } from 'vitest';
import { greetingReply, isPlainGreeting } from './greeting';

describe('first-message greetings (CHAT-RELIABILITY-PLAN R6.1)', () => {
  it.each([
    'hi',
    'Hi!',
    'hello there',
    'hey 👋',
    'Good morning',
    'salam',
    'Assalamu alaikum',
    "what's up?",
  ])('"%s" is a plain greeting', (text) => {
    expect(isPlainGreeting(text)).toBe(true);
  });

  it.each([
    'hi, I run a bakery in Leeds',
    'Hey there, mobile plumber in Leeds',
    'Hello! We are a family bakery',
    'salam, I own a salon in Lahore',
    'hello I need a website for my salon',
    'help',
    'I want a website',
    '',
  ])('"%s" goes to the model', (text) => {
    expect(isPlainGreeting(text)).toBe(false);
  });

  it('greets by first name, and asks what the business does', () => {
    const reply = greetingReply('Sarah Khan', 'run-1');
    expect(reply.startsWith('Hi Sarah!')).toBe(true);
    expect(reply).toMatch(/business|What does/);
    expect(greetingReply(null, 'run-1').startsWith('Hi there!')).toBe(true);
  });
});
