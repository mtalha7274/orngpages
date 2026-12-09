import { create } from 'zustand';

export type ThemePreference = 'light' | 'dark' | 'system';

/** Shared with public/theme-init.js, which applies it before the first paint. */
const STORAGE_KEY = 'orngpages-theme';
const FADE_MS = 320;

const darkQuery = () => window.matchMedia('(prefers-color-scheme: dark)');

function readPreference(): ThemePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

function resolve(preference: ThemePreference): 'light' | 'dark' {
  return preference === 'system' ? (darkQuery().matches ? 'dark' : 'light') : preference;
}

let fadeTimer: ReturnType<typeof setTimeout> | undefined;

/** Puts the theme on <html>, cross-fading colors when it changes, and tints the browser bar to match. */
function apply(theme: 'light' | 'dark', fade: boolean) {
  const root = document.documentElement;
  if (root.classList.contains('dark') === (theme === 'dark')) {
    return;
  }
  if (fade) {
    root.classList.add('theme-changing');
    clearTimeout(fadeTimer);
    fadeTimer = setTimeout(() => root.classList.remove('theme-changing'), FADE_MS);
  }
  root.classList.toggle('dark', theme === 'dark');
  const paper = getComputedStyle(root).getPropertyValue('--paper').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', paper);
}

interface ThemeState {
  preference: ThemePreference;
  resolved: 'light' | 'dark';
  setPreference: (preference: ThemePreference) => void;
}

export const useTheme = create<ThemeState>()((set) => ({
  preference: readPreference(),
  resolved: resolve(readPreference()),
  setPreference: (preference) => {
    try {
      if (preference === 'system') {
        localStorage.removeItem(STORAGE_KEY);
      } else {
        localStorage.setItem(STORAGE_KEY, preference);
      }
    } catch {
      // Storage blocked: the choice lasts until the tab closes.
    }
    const resolved = resolve(preference);
    apply(resolved, true);
    set({ preference, resolved });
  },
}));

/** Applies the saved theme and follows the system while the preference is "system". Returns the cleanup. */
export function listenToSystemTheme(): () => void {
  apply(useTheme.getState().resolved, false);
  const query = darkQuery();
  const onChange = () => {
    if (useTheme.getState().preference === 'system') {
      const resolved = resolve('system');
      apply(resolved, true);
      useTheme.setState({ resolved });
    }
  };
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}
