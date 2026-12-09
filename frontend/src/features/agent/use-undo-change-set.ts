import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { redoChangeSet, revertChangeSet } from './api';
import { useLiveStore } from './live-store';

export type UndoResult = 'ok' | 'conflict' | 'error';

/** Shared by the top bar Undo button (F6.2.3) and per-chip Undo/Redo (F7.3.4). */
export function useUndoChangeSet(projectId: string) {
  const queryClient = useQueryClient();

  const revert = useMutation({
    mutationFn: (changeSetId: string) => revertChangeSet(projectId, changeSetId),
    meta: { suppressErrorToast: true },
  });
  const reapply = useMutation({
    mutationFn: (changeSetId: string) => redoChangeSet(projectId, changeSetId),
    meta: { suppressErrorToast: true },
  });

  const undo = async (changeSetId: string): Promise<UndoResult> => {
    try {
      await revert.mutateAsync(changeSetId);
      void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
      useLiveStore.getState().markChangeSetUndone(projectId, changeSetId, true);
      return 'ok';
    } catch (error) {
      if (isApiError(error) && error.code === 'REVERT_CONFLICT') {
        return 'conflict';
      }
      return 'error';
    }
  };

  const redo = async (changeSetId: string): Promise<boolean> => {
    try {
      await reapply.mutateAsync(changeSetId);
      void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
      useLiveStore.getState().markChangeSetUndone(projectId, changeSetId, false);
      return true;
    } catch {
      return false;
    }
  };

  return { undo, redo, pending: revert.isPending || reapply.isPending };
}
