import { describe, expect, it } from 'vitest';
import { nearestRegion, scheduleWords } from './words';

describe('the Supabase page’s words', () => {
  it.each([
    ['0 18 * * *', 'Every day at 18:00 UTC'],
    ['5 7 * * 1', 'Every Monday at 07:05 UTC'],
    ['30 6 * * 1-5', 'Monday to Friday at 06:30 UTC'],
    ['*/15 * * * *', 'Every 15 minutes'],
    ['0 */6 * * *', 'Every 6 hours'],
    ['0 * * * *', 'Every hour'],
    ['0 9 1 * *', '0 9 1 * * (UTC)'],
  ])('says %s as people do', (cron, words) => expect(scheduleWords(cron)).toBe(words));

  it('starts with the part of the world the owner is in', () => {
    const ids = ['group:americas', 'group:emea', 'group:apac', 'eu-central-1'];
    expect(nearestRegion(ids, 'America/Chicago')).toBe('group:americas');
    expect(nearestRegion(ids, 'Asia/Karachi')).toBe('group:apac');
    expect(nearestRegion(ids, 'Europe/Berlin')).toBe('group:emea');
    expect(nearestRegion(['eu-central-1'], 'Asia/Karachi')).toBe('eu-central-1');
  });
});
