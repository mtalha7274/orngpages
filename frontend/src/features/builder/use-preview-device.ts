import { useState } from 'react';
import type { PreviewDevice } from '@/features/preview/preview-types';

const STORAGE_KEY = 'orngpages-preview-device';
const VALID_DEVICES = new Set<PreviewDevice>(['desktop', 'tablet', 'mobile']);

function readStored(fallback: PreviewDevice): PreviewDevice {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored && VALID_DEVICES.has(stored as PreviewDevice)
      ? (stored as PreviewDevice)
      : fallback;
  } catch {
    return fallback;
  }
}

/** The chosen preview width persists per user across sessions (F8.4.3). */
export function usePreviewDevice(
  fallback: PreviewDevice,
): [PreviewDevice, (device: PreviewDevice) => void] {
  const [device, setDevice] = useState<PreviewDevice>(() => readStored(fallback));

  const setPersisted = (next: PreviewDevice) => {
    setDevice(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Storage unavailable (private mode); the choice just won't survive a reload.
    }
  };

  return [device, setPersisted];
}
