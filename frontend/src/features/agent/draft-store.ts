import { create } from 'zustand';

interface DraftPrefillState {
  text: string | null;
  /** The site it's meant for (MULTI-PROJECT M4.1); `null` means whichever site's chat is open. */
  projectId: string | null;
  /** Counts prefills, so the same text asked for twice still lands the second time. */
  nonce: number;
  /** BUILDER-ENHANCEMENTS J10: sent as the owner's message instead of typed in (the building canvas's Continue). */
  send: boolean;
  /** K4: the option the sent message answers (`make-real-publish` from the Publish flow), so the runner knows. */
  optionId: string | null;
  /** Prefills the composer from outside the chat feature (e.g. "Ask AI to fix" in the publish dialog).
   * Pass `projectId` when the owner is being taken to a site's builder (a lead toast, a lead's page). */
  prefill: (text: string, projectId?: string) => void;
  /** Sends the text in the open chat of this site, as if the owner typed it and pressed send. */
  sendNow: (text: string, projectId: string, optionId?: string) => void;
  clear: () => void;
}

export const useDraftPrefillStore = create<DraftPrefillState>((set) => ({
  text: null,
  projectId: null,
  nonce: 0,
  send: false,
  optionId: null,
  prefill: (text, projectId) =>
    set((state) => ({
      text,
      projectId: projectId ?? null,
      nonce: state.nonce + 1,
      send: false,
      optionId: null,
    })),
  sendNow: (text, projectId, optionId) =>
    set((state) => ({
      text,
      projectId,
      nonce: state.nonce + 1,
      send: true,
      optionId: optionId ?? null,
    })),
  clear: () => set({ text: null, projectId: null, send: false, optionId: null }),
}));
