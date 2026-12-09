import { create } from 'zustand';

/**
 * CE1.6 / CE1.6b: the owner's unsaved edits, per project. They live outside the Code view so switching to Preview or
 * Chat keeps them, and in `sessionStorage` so a reload keeps them too (a convenience: storage may be blocked).
 */
export interface CodeDraft {
  content: string;
  /** The file as the server had it when the owner started this draft; null for a file that wasn't there. A newer
   * server copy means the AI changed it too (CE1.6), until the owner reviews it. */
  base: string | null;
}

type Drafts = Record<string, CodeDraft>;

interface CodeDraftsState {
  byProject: Record<string, Drafts>;
  /** Sets one file's draft; `base` is kept from an existing draft. A draft equal to its base is dropped. */
  setDraft: (projectId: string, path: string, content: string, base: string | null) => void;
  /** After a review: the draft now builds on this server copy. */
  rebase: (projectId: string, path: string, base: string | null) => void;
  discard: (projectId: string, paths?: string[]) => void;
}

const storageKey = (projectId: string) => `orngpages-code-drafts:${projectId}`;

function load(projectId: string): Drafts {
  try {
    const raw = sessionStorage.getItem(storageKey(projectId));
    return raw ? (JSON.parse(raw) as Drafts) : {};
  } catch {
    return {};
  }
}

function persist(projectId: string, drafts: Drafts) {
  try {
    if (Object.keys(drafts).length === 0) {
      sessionStorage.removeItem(storageKey(projectId));
    } else {
      sessionStorage.setItem(storageKey(projectId), JSON.stringify(drafts));
    }
  } catch {
    // Not kept across a reload this time; the drafts still live in memory.
  }
}

export const useCodeDraftsStore = create<CodeDraftsState>()((set, get) => {
  const write = (projectId: string, next: Drafts) => {
    persist(projectId, next);
    set((state) => ({ byProject: { ...state.byProject, [projectId]: next } }));
  };
  const current = (projectId: string) => get().byProject[projectId] ?? load(projectId);
  return {
    byProject: {},
    setDraft: (projectId, path, content, base) => {
      const drafts = { ...current(projectId) };
      const existing = drafts[path];
      const kept = existing ? existing.base : base;
      if (content === kept) {
        delete drafts[path];
      } else {
        drafts[path] = { content, base: kept };
      }
      write(projectId, drafts);
    },
    rebase: (projectId, path, base) => {
      const drafts = { ...current(projectId) };
      const draft = drafts[path];
      if (!draft) {
        return;
      }
      if (draft.content === base) {
        delete drafts[path];
      } else {
        drafts[path] = { ...draft, base };
      }
      write(projectId, drafts);
    },
    discard: (projectId, paths) => {
      if (!paths) {
        write(projectId, {});
        return;
      }
      const drafts = { ...current(projectId) };
      for (const path of paths) {
        delete drafts[path];
      }
      write(projectId, drafts);
    },
  };
});

const EMPTY: Drafts = {};

/** This project's drafts (read from `sessionStorage` the first time). */
export function useCodeDrafts(projectId: string): Drafts {
  const drafts = useCodeDraftsStore((state) => state.byProject[projectId]);
  if (drafts === undefined) {
    const loaded = load(projectId);
    if (Object.keys(loaded).length > 0) {
      // Seeds the store once; later reads come from it.
      queueMicrotask(() => {
        if (!useCodeDraftsStore.getState().byProject[projectId]) {
          useCodeDraftsStore.setState((state) => ({
            byProject: { ...state.byProject, [projectId]: loaded },
          }));
        }
      });
      return loaded;
    }
    return EMPTY;
  }
  return drafts;
}

export function hasCodeDrafts(projectId: string): boolean {
  const drafts = useCodeDraftsStore.getState().byProject[projectId] ?? load(projectId);
  return Object.keys(drafts).length > 0;
}
