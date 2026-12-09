import { create } from 'zustand';

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

/** EXPERIENCE-PLAN U5.3: "Add to home screen". Chrome and Edge offer an install prompt we can trigger; iPhone
 * owners get the Share → Add to Home Screen steps instead. */
export const useInstallPrompt = create<{ event: InstallPromptEvent | null }>()(() => ({
  event: null,
}));

export function listenForInstallPrompt(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    useInstallPrompt.setState({ event: event as InstallPromptEvent });
  });
  window.addEventListener('appinstalled', () => useInstallPrompt.setState({ event: null }));
}

export function isInstalled(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent);
}

export async function promptInstall(): Promise<boolean> {
  const { event } = useInstallPrompt.getState();
  if (!event) {
    return false;
  }
  await event.prompt();
  const { outcome } = await event.userChoice;
  useInstallPrompt.setState({ event: null });
  return outcome === 'accepted';
}
