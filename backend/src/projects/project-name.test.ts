import { describe, expect, it } from 'vitest';
import { nameFromMessage } from './project-name';

describe('nameFromMessage (BQ5.4)', () => {
  it.each([
    ['Build a website for my bakery in Austin', 'Bakery'],
    ['I want a dating app where people match by hobbies', 'Dating App'],
    ['Make me a modern pool cleaning website', 'Pool Cleaning'],
    ['My salon is called Glow Studio, make a site', 'Glow Studio'],
    ['Create a site for "Rosa\'s Tacos"', "Rosa's Tacos"],
    ['hi', null],
  ])('%s → %s', (message, name) => {
    expect(nameFromMessage(message)).toBe(name);
  });
});
