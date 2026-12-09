import type { GitHubProjectDto, Project } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { ResponsiveDialog } from '@/components/common/ResponsiveDialog';
import { Button } from '@/components/ui/button';
import { useSingleOwner } from '@/features/platform/api';
import { cn } from '@/lib/utils';
import { githubStateQuery } from './api';
import { GitHubMark } from './GitHubMark';
import { GitHubPanel } from './GitHubPanel';

function dotClass(state: GitHubProjectDto | undefined): string | null {
  const link = state?.link;
  if (!link) return null;
  if (link.status === 'active')
    return link.pending ? 'bg-amber-400 animate-pulse' : 'bg-emerald-500';
  return 'bg-amber-500';
}

/**
 * CODE-EXPORT-PLAN CE5.9: GitHub in the Code view's bar. Hidden while GitHub isn't set up on the server; otherwise a
 * small button (with a status dot once linked) that opens the GitHub card.
 */
export function GitHubButton({
  project,
  compact = false,
}: {
  project: Project;
  compact?: boolean;
}) {
  const { data } = useQuery(githubStateQuery(project.id));
  const location = useLocation();
  const navigate = useNavigate();
  // Back from GitHub's connect flow (the callback page): the card opens where it left off.
  const returning = (location.state as { openGitHub?: string } | null)?.openGitHub === project.id;
  const [open, setOpen] = useState(returning);
  const singleOwner = useSingleOwner();

  useEffect(() => {
    if (returning) {
      void navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [returning, navigate, location.pathname, location.search]);

  if (data && !data.available && singleOwner) {
    // OPEN-SOURCE-PLAN OS2.2.3: a self-hosted install without its GitHub App keys: the way to set them up.
    return (
      <Button
        asChild
        variant="ghost"
        size={compact ? 'icon-sm' : 'sm'}
        className={cn('text-muted-foreground', compact && 'size-7')}
        title="GitHub sync needs its keys: set them up on the Keys page"
      >
        <Link to="/keys#github" aria-label={compact ? 'Set up GitHub sync' : undefined}>
          <GitHubMark className="size-3.5" />
          {!compact && <span>Set up GitHub</span>}
        </Link>
      </Button>
    );
  }
  if (!data?.available) return null;
  const dot = dotClass(data);

  return (
    <>
      <Button
        variant="ghost"
        size={compact ? 'icon-sm' : 'sm'}
        className={cn('relative', compact && 'size-7')}
        onClick={() => setOpen(true)}
        aria-label={compact ? 'GitHub' : undefined}
      >
        <GitHubMark className="size-3.5" />
        {!compact && <span>GitHub</span>}
        {dot && (
          <span aria-hidden className={cn('absolute top-1 right-1 size-1.5 rounded-full', dot)} />
        )}
      </Button>
      <ResponsiveDialog open={open} onOpenChange={setOpen} title="GitHub" className="sm:max-w-md">
        <GitHubPanel project={project} state={data} returnTo="code" />
      </ResponsiveDialog>
    </>
  );
}
