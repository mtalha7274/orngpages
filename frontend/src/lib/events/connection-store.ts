import { create } from 'zustand';

export type EventsConnectionStatus = 'connected' | 'reconnecting' | 'offline';

interface ConnectionState {
  status: EventsConnectionStatus;
  setStatus: (status: EventsConnectionStatus) => void;
}

/** Drives the "reconnecting…" banner and the publish/domain polling fallbacks (F10.1.3). */
export const useEventsConnection = create<ConnectionState>((set) => ({
  status: 'offline',
  setStatus: (status) => set({ status }),
}));
