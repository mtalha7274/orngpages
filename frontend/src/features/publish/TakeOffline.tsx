import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Button } from '@/components/ui/button';
import { queryKeys } from '@/lib/api/query-keys';
import { toast } from '@/lib/toast';
import { unpublishProject } from './api';

/** Take a live project offline (visitors see a "coming soon" page until the next publish). Under Settings → Publishing, the
 * project's address on the web; it was in the History tab until that was removed (2026-10-15). */
export function TakeOffline({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const takeOffline = async () => {
    setBusy(true);
    try {
      await unpublishProject(projectId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.project(projectId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.projects() }),
      ]);
      toast('Your project is offline. Visitors will see a "coming soon" page.');
    } catch {
      toast.error("Couldn't take your project offline. Please try again.");
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };

  // Settings → Publishing describes it in the row; this is the row's button and its confirmation.
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="text-destructive hover:text-destructive"
        onClick={() => setConfirm(true)}
      >
        Take offline
      </Button>

      <ResponsiveDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Take your project offline?"
        description='Visitors to your project will see a "coming soon" page until you publish again.'
        footer={
          <>
            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirm(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void takeOffline()}
              disabled={busy}
            >
              Take offline
            </Button>
          </>
        }
      />
    </>
  );
}
