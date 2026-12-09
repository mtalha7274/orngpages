import { useRef } from 'react';
import { useBlocker } from 'react-router';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { hasCodeDrafts, useCodeDraftsStore } from './drafts-store';

/**
 * CE1.6b: leaving the builder with unsaved code asks first. Moving between Preview, Code, Chat and the project panel
 * keeps the drafts, so only a path outside this project counts. Small on purpose: it ships with the builder, not the
 * Code view's chunk.
 */
export function LeaveCodeGuard({ projectId }: { projectId: string }) {
  const blocker = useBlocker(
    ({ nextLocation }) =>
      !nextLocation.pathname.startsWith(`/projects/${projectId}`) && hasCodeDrafts(projectId),
  );
  const leaving = useRef(false);
  return (
    <ConfirmDialog
      open={blocker.state === 'blocked'}
      onOpenChange={(open) => {
        if (!open && !leaving.current && blocker.state === 'blocked') {
          blocker.reset();
        }
      }}
      title="Leave without saving your code?"
      description="You have code changes that aren't saved yet. Leaving discards them."
      confirmLabel="Discard and leave"
      cancelLabel="Stay"
      destructive
      onConfirm={() => {
        useCodeDraftsStore.getState().discard(projectId);
        if (blocker.state === 'blocked') {
          leaving.current = true;
          blocker.proceed();
        }
      }}
    />
  );
}
