import { create } from 'zustand';

/** The chat's share of the desktop builder's width before the owner resizes it (percent). */
export const DEFAULT_CHAT_PERCENT = 30;
/** The tablet builder's fixed chat column. */
export const TABLET_CHAT_PX = 360;

interface ChatWidthState {
  /** The desktop chat panel's width in percent, as the panels report it (live while dragging). */
  percent: number;
  setPercent: (percent: number) => void;
}

/** The top bar's chat side follows the chat panel's width. A store, so a drag re-renders only that part of the bar,
 * not the whole builder. */
export const useChatWidthStore = create<ChatWidthState>((set) => ({
  percent: DEFAULT_CHAT_PERCENT,
  setPercent: (percent) => set({ percent }),
}));
