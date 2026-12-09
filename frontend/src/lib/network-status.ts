import { create } from 'zustand';

interface NetworkState {
  browserOnline: boolean;
  /** Set when a request fails at the network level; cleared by the next successful request. */
  requestsFailing: boolean;
}

export const useNetworkStore = create<NetworkState>()(() => ({
  browserOnline: typeof navigator === 'undefined' ? true : navigator.onLine,
  requestsFailing: false,
}));

export function reportNetworkFailure() {
  useNetworkStore.setState({ requestsFailing: true });
}

export function reportNetworkSuccess() {
  if (useNetworkStore.getState().requestsFailing) {
    useNetworkStore.setState({ requestsFailing: false });
  }
}

/** Mirrors the browser's online/offline events into the store. Returns an unsubscribe function. */
export function listenToBrowserConnectivity(): () => void {
  const update = () =>
    useNetworkStore.setState({ browserOnline: navigator.onLine, requestsFailing: false });
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  return () => {
    window.removeEventListener('online', update);
    window.removeEventListener('offline', update);
  };
}

/** True while the browser is offline or requests can't reach the server. Used by the chat composer (F7.5.2). */
export function useIsOffline(): boolean {
  return useNetworkStore((state) => !state.browserOnline || state.requestsFailing);
}
