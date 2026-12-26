import { useQuery } from '@tanstack/react-query';
import { InlineError } from '@/components/common/InlineError';
import { SettingsGroup } from '@/components/common/SettingsLayout';
import { Skeleton } from '@/components/ui/skeleton';
import { githubStateQuery } from '@/features/github/api';
import { GitHubPanel } from '@/features/github/GitHubPanel';
import { askOwner, can } from '@/features/projects/access';
import { useProject } from '@/features/projects/use-project';

/** CODE-EXPORT-PLAN CE5.9: Integrations → GitHub: the Code view's GitHub card, here too (in Settings until 2026-12-23). */
export function Component() {
  const project = useProject();
  const owner = can(project, 'owner');
  const { data, isError, refetch } = useQuery({
    ...githubStateQuery(project.id),
    enabled: owner,
  });
  if (isError && !data) {
    return (
      <div className="px-5 pt-6 @lg:px-8">
        <InlineError message="GitHub didn’t load." onRetry={() => void refetch()} />
      </div>
    );
  }
  return (
    <SettingsGroup
      id="github"
      title="GitHub"
      description="Keep your site's code in a GitHub repository you own, in step both ways: work on it here, or on your own computer."
    >
      <div className="px-4 pt-4">
        {!owner ? (
          <Plain>Only {askOwner(project)} can connect this project to GitHub.</Plain>
        ) : !data ? (
          <output
            aria-label="Loading GitHub"
            className="flex flex-col items-center gap-5 pt-1 pb-5"
          >
            <Skeleton className="size-10 rounded-xl" />
            <Skeleton className="h-4 w-44" />
            <Skeleton className="h-8 w-36 rounded-full" />
          </output>
        ) : data.available ? (
          <GitHubPanel project={project} state={data} returnTo="settings" />
        ) : (
          <Plain>GitHub isn’t set up on this server.</Plain>
        )}
      </div>
    </SettingsGroup>
  );
}

function Plain({ children }: { children: React.ReactNode }) {
  return <p className="pb-4 text-[13px] text-pretty text-muted-foreground">{children}</p>;
}
