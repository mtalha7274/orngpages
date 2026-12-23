import type { BackendFunction, BackendStatus } from '@repo/shared/backend';
import type { StatusTone } from '@/components/common/StatusPill';

/**
 * The region to start with: Supabase recommends the one nearest to whoever asks, which is our server, so the owner's
 * time zone says it better. They can pick another.
 */
export function nearestRegion(
  ids: readonly string[],
  timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '',
): string | undefined {
  const area = timeZone.split('/')[0];
  const group =
    area === 'America'
      ? 'group:americas'
      : area === 'Asia' || area === 'Australia' || area === 'Pacific'
        ? 'group:apac'
        : 'group:emea';
  return ids.find((id) => id === group) ?? ids[0];
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const NUMBER = /^\d{1,2}$/;

/** Five cron fields (UTC) as people say them; the fields themselves when it's anything unusual. */
export function scheduleWords(cron: string): string {
  const [minute = '', hour = '', day = '', month = '', weekday = ''] = cron.trim().split(/\s+/);
  const daily = day === '*' && month === '*';
  const every = /^\*\/(\d{1,2})$/;
  if (daily && weekday === '*') {
    const minutes = every.exec(minute)?.[1];
    if (minutes && hour === '*') return `Every ${minutes} minutes`;
    if (minute === '*' && hour === '*') return 'Every minute';
    const hours = every.exec(hour)?.[1];
    if (hours && NUMBER.test(minute)) return `Every ${hours} hours`;
    if (hour === '*' && NUMBER.test(minute)) return 'Every hour';
  }
  if (daily && NUMBER.test(minute) && NUMBER.test(hour)) {
    const time = `${hour.padStart(2, '0')}:${minute.padStart(2, '0')} UTC`;
    if (weekday === '*') return `Every day at ${time}`;
    if (weekday === '1-5') return `Monday to Friday at ${time}`;
    const name = NUMBER.test(weekday) ? DAYS[Number(weekday) % 7] : undefined;
    if (name) return `Every ${name} at ${time}`;
  }
  return `${cron} (UTC)`;
}

/** Who a function answers to. */
export function functionWords({ access, schedule }: BackendFunction): string {
  switch (access) {
    case 'signed-in':
      return 'Called by signed-in visitors';
    case 'public':
      return 'Anyone can call it';
    case 'webhook':
      return 'Called by another service';
    case 'schedule':
      return schedule ? scheduleWords(schedule) : 'Runs on a timer';
    default:
      return 'Put on Supabase outside this project';
  }
}

export const FUNCTION_STATE_WORDS: Record<
  BackendFunction['state'],
  { label: string; tone: 'success' | 'warning' | 'neutral' }
> = {
  live: { label: 'Up to date', tone: 'success' },
  changed: { label: 'Changed since', tone: 'warning' },
  'not-deployed': { label: 'Not live yet', tone: 'warning' },
  'no-file': { label: 'Not in this project', tone: 'neutral' },
};

/** How a connected Supabase is doing, on its page and in the list of integrations. */
export const BACKEND_STATUS_WORDS: Record<BackendStatus, { label: string; tone: StatusTone }> = {
  starting: { label: 'Starting', tone: 'info' },
  ready: { label: 'Working', tone: 'success' },
  paused: { label: 'Paused', tone: 'warning' },
  revoked: { label: 'Reconnect needed', tone: 'warning' },
  unreachable: { label: 'Not answering', tone: 'warning' },
  gone: { label: 'Gone', tone: 'danger' },
  failed: { label: 'Didn’t start', tone: 'danger' },
};
