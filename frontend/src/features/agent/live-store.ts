import type { BuildStatusData } from '@repo/shared/agent';
import { create } from 'zustand';

export interface LastChangeSet {
  id: string;
  summary: string;
  undone: boolean;
}

export interface PendingHighlight {
  contentVersion: number;
  sectionIds: string[];
  /** De-duplicates the same change arriving from the chat stream and from `/events` (A9.1). */
  changeSetId: string;
  /** MF11.9: the page to show first (a card's "Show on page"). */
  path?: string;
}

export interface ProjectLiveState {
  /** Chats currently streaming a run, by session id, with the step the AI is on ("Updating your headline…"). */
  working: Record<string, string | null>;
  /** Sections a running tool is about to change: the preview's "The AI is working here" shimmer (A9.2). */
  editingSectionIds: string[];
  pendingHighlight: PendingHighlight | null;
  seenChangeSetIds: string[];
  lastChangeSet: LastChangeSet | null;
  budgetExceededUntil: string | null;
  /** Bumped by a step's "Show": the mobile layout switches to the Preview tab (A9.3). */
  showNonce: number;
  /** BUILDER-ENHANCEMENTS J9: each streaming chat's build phases so far, in code's words (`data-build-status`). A phase
   * repeated (another try) replaces the one before it. Cleared when the run ends. */
  buildStatus: Record<string, BuildStatusData[]>;
}

const empty: ProjectLiveState = {
  working: {},
  editingSectionIds: [],
  pendingHighlight: null,
  seenChangeSetIds: [],
  lastChangeSet: null,
  budgetExceededUntil: null,
  showNonce: 0,
  buildStatus: {},
};

const MAX_SEEN = 50;

interface LiveStore {
  byProject: Record<string, ProjectLiveState>;
  setWorking: (projectId: string, sessionId: string, step: string | null | undefined) => void;
  setBuildStatus: (projectId: string, sessionId: string, status: BuildStatusData) => void;
  setEditing: (projectId: string, sectionIds: string[], active: boolean) => void;
  /** Returns false when this change was already highlighted (it arrived by the other route first). */
  recordChange: (
    projectId: string,
    change: { changeSetId: string; contentVersion: number; sectionIds: string[]; summary?: string },
  ) => boolean;
  setLastChangeSummary: (projectId: string, changeSetId: string, summary: string) => void;
  markChangeSetUndone: (projectId: string, changeSetId: string, undone: boolean) => void;
  clearPendingHighlight: (projectId: string) => void;
  /** A step's "Show" (A9.3): highlight these sections now and bring the preview forward; on `path` when given. */
  showSections: (projectId: string, sectionIds: string[], path?: string) => void;
  setBudgetExceeded: (projectId: string, until: string | null) => void;
  reset: () => void;
}

function update(
  state: LiveStore,
  projectId: string,
  patch: (current: ProjectLiveState) => Partial<ProjectLiveState>,
): Pick<LiveStore, 'byProject'> {
  const current = state.byProject[projectId] ?? empty;
  return { byProject: { ...state.byProject, [projectId]: { ...current, ...patch(current) } } };
}

/** Live, cross-component agent state per project: what the preview, top bar and mobile tabs need to know about
 * runs that are streaming in any open chat (replaces the old per-turn chat store, F7.1). */
export const useLiveStore = create<LiveStore>()((set) => ({
  byProject: {},
  setWorking: (projectId, sessionId, step) =>
    set((state) =>
      update(state, projectId, (current) => {
        const working = { ...current.working };
        let buildStatus = current.buildStatus;
        if (step === undefined) {
          delete working[sessionId];
          if (sessionId in buildStatus) {
            buildStatus = { ...buildStatus };
            delete buildStatus[sessionId];
          }
        } else {
          working[sessionId] = step;
        }
        const running = Object.keys(working).length > 0;
        return {
          working,
          buildStatus,
          ...(running ? {} : { editingSectionIds: [] }),
        };
      }),
    ),
  setBuildStatus: (projectId, sessionId, status) =>
    set((state) =>
      update(state, projectId, (current) => {
        const log = current.buildStatus[sessionId] ?? [];
        const last = log.at(-1);
        // The same phase again (a later try, a replayed event) replaces the one before it.
        const next =
          last?.phase === status.phase ? [...log.slice(0, -1), status] : [...log, status];
        return { buildStatus: { ...current.buildStatus, [sessionId]: next.slice(-12) } };
      }),
    ),
  setEditing: (projectId, sectionIds, active) =>
    set((state) =>
      update(state, projectId, (current) => ({
        editingSectionIds: active
          ? [...new Set([...current.editingSectionIds, ...sectionIds])]
          : current.editingSectionIds.filter((id) => !sectionIds.includes(id)),
      })),
    ),
  recordChange: (projectId, change) => {
    const seen = useLiveStore.getState().byProject[projectId]?.seenChangeSetIds ?? [];
    if (seen.includes(change.changeSetId)) {
      return false;
    }
    set((state) =>
      update(state, projectId, (current) => ({
        seenChangeSetIds: [...current.seenChangeSetIds, change.changeSetId].slice(-MAX_SEEN),
        pendingHighlight: {
          changeSetId: change.changeSetId,
          contentVersion: change.contentVersion,
          sectionIds: change.sectionIds,
        },
        lastChangeSet: {
          id: change.changeSetId,
          summary: change.summary ?? current.lastChangeSet?.summary ?? 'Last change',
          undone: false,
        },
      })),
    );
    return true;
  },
  setLastChangeSummary: (projectId, changeSetId, summary) =>
    set((state) =>
      update(state, projectId, (current) =>
        current.lastChangeSet?.id === changeSetId
          ? { lastChangeSet: { ...current.lastChangeSet, summary } }
          : {},
      ),
    ),
  markChangeSetUndone: (projectId, changeSetId, undone) =>
    set((state) =>
      update(state, projectId, (current) =>
        current.lastChangeSet?.id === changeSetId
          ? { lastChangeSet: { ...current.lastChangeSet, undone } }
          : {},
      ),
    ),
  showSections: (projectId, sectionIds, path) =>
    set((state) =>
      update(state, projectId, (current) => ({
        pendingHighlight: {
          changeSetId: `show-${current.showNonce + 1}`,
          contentVersion: 0,
          sectionIds,
          ...(path ? { path } : {}),
        },
        showNonce: current.showNonce + 1,
      })),
    ),
  clearPendingHighlight: (projectId) =>
    set((state) => update(state, projectId, () => ({ pendingHighlight: null }))),
  setBudgetExceeded: (projectId, until) =>
    set((state) => update(state, projectId, () => ({ budgetExceededUntil: until }))),
  reset: () => set({ byProject: {} }),
}));

export function useProjectLive(projectId: string): ProjectLiveState {
  return useLiveStore((state) => state.byProject[projectId] ?? empty);
}
