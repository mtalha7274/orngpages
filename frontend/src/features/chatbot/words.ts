import type { ProjectChatbot } from '@repo/shared/assistant';
import type { StatusTone } from '@/components/common/StatusPill';

/** OC2.13: why a bot isn't answering, in a few words. */
export const BOT_STATUS_SHORT: Record<string, string> = {
  paused: 'Paused',
  out_of_credits: 'Out of credits',
  plan_paused: 'Over the plan’s bots',
  daily_cap: 'At today’s spending cap',
  empty: 'Nothing in its memory yet',
  off: 'Not answering',
};

/** How a connected chatbot is doing, for the list of integrations. Null: not connected. */
export function chatbotStatus(state: ProjectChatbot): { label: string; tone: StatusTone } | null {
  if (!state.connected) return null;
  switch (state.status) {
    case 'key_invalid':
      return { label: 'Reconnect needed', tone: 'warning' };
    case 'suspended':
      return { label: 'Suspended', tone: 'danger' };
    case 'bot_gone':
    case 'pick_bot':
      return { label: 'Choose a bot', tone: 'warning' };
    default:
  }
  if (!state.botId) return { label: 'Choose a bot', tone: 'warning' };
  if (!state.showPopup) return { label: 'Hidden', tone: 'neutral' };
  if (state.needsPlan) return { label: 'Needs a plan', tone: 'warning' };
  // Its pages are on their way: "nothing in its memory" isn't true for long.
  if (state.learning) return { label: 'Learning your pages', tone: 'info' };
  const why = state.botStatus && BOT_STATUS_SHORT[state.botStatus];
  return why ? { label: why, tone: 'warning' } : { label: 'Connected', tone: 'success' };
}
