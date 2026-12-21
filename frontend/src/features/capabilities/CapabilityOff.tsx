import { CAPABILITIES, type CapabilityId } from '@repo/shared/app';
import { Button } from '@/components/ui/button';
import { OnSupabase, useSupabase } from '@/features/backend/OnSupabase';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { useProject } from '@/features/projects/use-project';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { useEnableCapability } from './api';

/** A capability's page while it's off (someone followed a link to it): what it does and one button to turn it on. */
export function CapabilityOff({ capability }: { capability: CapabilityId }) {
  const project = useProject();
  const enable = useEnableCapability(project.id);
  const supabase = useSupabase(project.id);
  const info = CAPABILITIES[capability];
  if (supabase && (capability === 'users' || capability === 'files')) {
    return <OnSupabase projectId={project.id} backend={supabase} what={capability} />;
  }
  return (
    <PanelEmpty
      capability={capability}
      title={`${info.label} is off`}
      description={`${info.summary} The AI turns it on by itself when a request needs it.`}
      action={
        <Button
          type="button"
          size="sm"
          disabled={enable.isPending}
          onClick={() =>
            enable.mutate(capability, {
              onSuccess: () => toast(`${info.label} is on`),
              onError: (error) =>
                toast.error(isApiError(error) ? error.message : "That didn't turn on. Try again."),
            })
          }
        >
          {enable.isPending ? 'Turning on…' : `Turn on ${info.label}`}
        </Button>
      }
    />
  );
}
