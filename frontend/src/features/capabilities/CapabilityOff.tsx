import { integrationPath } from '@/features/integrations/paths';
import { BUILT_IN_BACKEND, CAPABILITIES, type CapabilityId } from '@repo/shared/app';
import { Link } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { Button } from '@/components/ui/button';
import { OnSupabase, useSupabase } from '@/features/backend/OnSupabase';
import { useHasBackendPage } from '@/features/backend/use-backend-page';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { useProject } from '@/features/projects/use-project';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { useBuiltInBackend, useEnableCapability } from './api';

/** A capability's page while it's off (someone followed a link to it): what it does and one button to turn it on. */
export function CapabilityOff({ capability }: { capability: CapabilityId }) {
  const project = useProject();
  const enable = useEnableCapability(project.id);
  const supabase = useSupabase(project.id);
  const builtIn = useBuiltInBackend(project.id);
  const canConnect = useHasBackendPage(project.id);
  const info = CAPABILITIES[capability];
  if (
    supabase &&
    (capability === 'users' ||
      capability === 'files' ||
      (capability === 'database' && builtIn === false))
  ) {
    return <OnSupabase projectId={project.id} backend={supabase} what={capability} />;
  }
  if (BUILT_IN_BACKEND.has(capability) && builtIn !== true) {
    // Not "Turn on" for a moment on a project that can't.
    if (builtIn === undefined) return <FullPageSpinner />;
    return (
      <PanelEmpty
        capability={capability}
        title={canConnect ? `${info.label} comes with Supabase` : `${info.label} isn’t available`}
        description={
          canConnect
            ? 'Connect your own Supabase, and the AI you connected builds your app’s database, sign-in and files there.'
            : 'This project can’t use it yet.'
        }
        action={
          canConnect && (
            <Button asChild size="sm">
              <Link to={integrationPath(project.id, 'supabase')}>Connect Supabase</Link>
            </Button>
          )
        }
      />
    );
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
