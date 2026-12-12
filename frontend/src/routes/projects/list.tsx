import type { DeletedProject, Project } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { EllipsisVertical, ExternalLink, Plus, RotateCcw, Search, FolderPlus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from '@/lib/toast';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState } from '@/components/common/EmptyState';
import { InlineError } from '@/components/common/InlineError';
import { PageHeader } from '@/components/common/PageHeader';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import {
  deleteProject,
  projectOverviewQuery,
  renameProject,
  restoreProject,
} from '@/features/projects/api';
import { edition, useStartChoices } from '@/edition/registry';
import { projectHomePath } from '@/features/projects/home-redirect';
import { forgetProject } from '@/features/projects/last-project';
import { editedAgo, SITE_STATUS_LABEL, siteStatus } from '@/features/projects/site-status';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { cn } from '@/lib/utils';
import { can } from '@/features/projects/access';
import { ownerViewUrl } from '@/lib/owner-link';
import { useNewProjectClick } from '@/features/onboarding/NewProjectDialog';
import { useBuilderChat, useHasFeature } from '@/features/auth/hooks';

/** A site's picture: its home-page screenshot, or a tile in its theme colours until one exists (M1.5). */
function Thumbnail({ project }: { project: Project }) {
  if (project.thumbnailUrl) {
    return (
      <img
        src={project.thumbnailUrl}
        alt=""
        loading="lazy"
        className="aspect-[16/10] w-full object-cover object-top transition-transform duration-700 ease-smooth group-hover:scale-[1.02]"
      />
    );
  }
  const colors = project.themeColors;
  return (
    <div
      aria-hidden
      className="flex aspect-[16/10] w-full items-end p-4"
      style={{ background: colors?.background ?? 'var(--muted)' }}
    >
      <div className="flex w-full flex-col gap-2">
        <span
          className="h-3 w-2/3 rounded-full"
          style={{ background: colors?.primary ?? 'var(--primary)' }}
        />
        <span className="h-2 w-1/2 rounded-full bg-foreground/10" />
      </div>
    </div>
  );
}

function SiteCard({
  project,
  onRename,
  onDelete,
}: {
  project: Project;
  /** Absent on a project someone else shared with this person: only its owner renames or deletes it. */
  onRename?: (name: string) => Promise<void>;
  onDelete?: () => void;
}) {
  const navigate = useNavigate();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(project.name);
  const status = siteStatus(project);
  const open = projectHomePath(project);

  const submitRename = async () => {
    const trimmed = name.trim();
    setRenaming(false);
    if (trimmed && trimmed !== project.name && onRename) {
      await onRename(trimmed);
    } else {
      setName(project.name);
    }
  };

  return (
    <li className="group relative flex flex-col gap-3">
      <Link
        to={open}
        aria-label={`Open ${project.name}`}
        className="block overflow-hidden rounded-xl border border-separator bg-card shadow-sm transition-shadow duration-300 outline-none group-hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <Thumbnail project={project} />
      </Link>
      <div className="flex items-start gap-2 px-0.5">
        <div className="min-w-0 flex-1">
          {renaming ? (
            <Input
              ref={(element) => element?.focus()}
              value={name}
              aria-label="Project name"
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
              onBlur={() => void submitRename()}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void submitRename();
                } else if (event.key === 'Escape') {
                  setName(project.name);
                  setRenaming(false);
                }
              }}
              className="h-7"
            />
          ) : (
            <Link to={open} className="block truncate text-[15px] font-medium hover:underline">
              {project.name}
            </Link>
          )}
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span
              aria-hidden
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                status === 'live' || status === 'live-unpublished'
                  ? 'bg-success'
                  : status === 'offline'
                    ? 'bg-warning'
                    : 'bg-muted-foreground/50',
              )}
            />
            <span className="truncate">
              {project.access
                ? `${project.access.ownerName ?? 'Shared'} · Edited ${editedAgo(project.updatedAt)}`
                : `${SITE_STATUS_LABEL[status]} · Edited ${editedAgo(project.updatedAt)}`}
            </span>
          </p>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`More for ${project.name}`}
              className="-mr-1.5 shrink-0 text-muted-foreground opacity-100 transition-opacity group-hover:opacity-100 data-[state=open]:opacity-100 sm:opacity-0 sm:focus-visible:opacity-100"
            >
              <EllipsisVertical aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => void navigate(open)}>Open</DropdownMenuItem>
            {project.liveUrl && status !== 'offline' && status !== 'draft' && (
              <DropdownMenuItem asChild>
                <a href={ownerViewUrl(project.liveUrl)} target="_blank" rel="noreferrer">
                  Open live site <ExternalLink aria-hidden className="ml-auto" />
                </a>
              </DropdownMenuItem>
            )}
            {onRename && (
              <DropdownMenuItem onSelect={() => setRenaming(true)}>Rename</DropdownMenuItem>
            )}
            {can(project, 'domains') && (
              <DropdownMenuItem asChild>
                <Link to={`/projects/${project.id}/settings#domains`}>Domain</Link>
              </DropdownMenuItem>
            )}
            {onDelete && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                  Delete…
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

/** TEAMS-PLAN TM1.5: projects other people share with this person (never self-hosted, where one person owns all). */
function SharedWithYou({ items }: { items: Project[] }) {
  if (items.length === 0) return null;
  return (
    <section
      aria-labelledby="shared-heading"
      className="mt-12 animate-in duration-300 fade-in motion-reduce:animate-none"
    >
      <h2 id="shared-heading" className="text-sm font-semibold text-muted-foreground">
        Shared with you
      </h2>
      <ul className="mt-4 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((project) => (
          <SiteCard key={project.id} project={project} />
        ))}
      </ul>
    </section>
  );
}

function DeleteDialog({
  project,
  onOpenChange,
  onConfirm,
}: {
  project: Project | null;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
}) {
  const [typed, setTyped] = useState('');
  const live = project ? siteStatus(project).startsWith('live') : false;
  return (
    <ConfirmDialog
      open={project !== null}
      onOpenChange={(open) => {
        setTyped('');
        onOpenChange(open);
      }}
      title={`Delete ${project?.name ?? 'this project'}?`}
      destructive
      confirmLabel="Delete project"
      description={`${
        live ? 'It goes offline straight away and its custom domain is disconnected. ' : ''
      }You can restore it from this page for 7 days; after that, the project, its data and its chats are deleted for good.`}
      confirmDisabled={live && typed.trim() !== project?.name}
      onConfirm={onConfirm}
    >
      {live && (
        // M2.2: a live site needs its name typed first.
        <div className="flex flex-col gap-1.5 text-sm">
          <label htmlFor="confirm-site-name">
            Type <strong>{project?.name}</strong> to confirm
          </label>
          <Input
            id="confirm-site-name"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      )}
    </ConfirmDialog>
  );
}

function RecentlyDeleted({
  items,
  onRestore,
  restoring,
}: {
  items: DeletedProject[];
  onRestore: (id: string) => void;
  restoring: string | null;
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="deleted-heading" className="mt-12">
      <h2 id="deleted-heading" className="text-sm font-semibold text-muted-foreground">
        Recently deleted
      </h2>
      <ul className="mt-3 divide-y divide-border/70 rounded-xl border border-border/70">
        {items.map((item) => (
          <li key={item.id} className="flex items-center gap-3 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{item.name}</p>
              <p className="text-xs text-muted-foreground">
                Deleted {editedAgo(item.deletedAt)} · restorable until{' '}
                {new Date(item.restoreUntil).toLocaleDateString()}
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              disabled={restoring === item.id}
              onClick={() => onRestore(item.id)}
            >
              <RotateCcw aria-hidden /> Restore
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** docs/archive/MULTI-PROJECT-PLAN.md M2: every site the owner has, with ways to open, rename, delete and restore. */
export function Component() {
  // OS1.3.7: re-engagement's "pick up where you left off" (hosted).
  const ProjectsNudge = edition().ProjectsNudge;
  const builderChat = useBuilderChat();
  // The edition's other ways to start (hosted: Templates; MCP-FIRST-PLAN MF2.2: not while the AI chat is off).
  const startChoices = useStartChoices();
  // MF9.3: with the AI chat off, New project asks the owner's AI to make it (a popup).
  const newProject = useNewProjectClick();
  const ownAi = useHasFeature('mcp');
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const overview = useQuery(projectOverviewQuery());
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [query, setQuery] = useState('');

  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.projectOverview() }),
      queryClient.invalidateQueries({ queryKey: queryKeys.projects() }),
    ]);

  const rename = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => renameProject(id, name),
    onSuccess: (project) => {
      queryClient.setQueryData(queryKeys.project(project.id), project);
      void refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (id: string) => deleteProject(id),
    onSuccess: (_result, id) => {
      forgetProject(id);
      queryClient.removeQueries({ queryKey: queryKeys.project(id) });
      toast('Project deleted. You can restore it for 7 days.');
      void refresh();
    },
  });
  const restore = useMutation({
    mutationFn: (id: string) => restoreProject(id),
    meta: { suppressErrorToast: true },
    onSuccess: (project) => {
      toast(`${project.name} is back. Publish it again when you're ready.`);
      void refresh();
    },
    onError: (error) => {
      toast.error(
        isApiError(error) && error.status !== 0
          ? error.message
          : "We couldn't restore that project.",
      );
    },
  });

  // OS1.4: no maxProjects means no limit (a single-owner install).
  const maxProjects = overview.data?.maxProjects;
  const atLimit = maxProjects !== undefined && (overview.data?.items.length ?? 0) >= maxProjects;
  // With no projects the empty state below has the same buttons: the header keeps only its title (you, 2026-12-07).
  const none = overview.data?.items.length === 0;
  const header = (
    <>
      <PageHeader
        title="Projects"
        actions={
          none ? null : (
            <>
              {startChoices.map((choice) => (
                <Link
                  key={choice.id}
                  to={choice.href(null)}
                  className={buttonVariants({ variant: 'outline' })}
                >
                  <choice.icon aria-hidden /> {choice.label}
                </Link>
              ))}
              {atLimit ? (
                <Button disabled title={`You can have up to ${maxProjects} projects`}>
                  <Plus aria-hidden /> New project
                </Button>
              ) : (
                <Link to="/onboarding/new" onClick={newProject} className={buttonVariants()}>
                  <Plus aria-hidden /> New project
                </Link>
              )}
            </>
          )
        }
      />
      {ProjectsNudge && <ProjectsNudge />}
    </>
  );

  if (overview.isPending) {
    return (
      <>
        {header}
        <ul className="mt-8 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3" aria-busy>
          {[0, 1, 2].map((index) => (
            <li key={index} className="flex flex-col gap-3">
              <Skeleton className="aspect-[16/10] w-full rounded-xl" />
              <Skeleton className="h-4 w-1/2" />
            </li>
          ))}
        </ul>
      </>
    );
  }
  if (overview.isError) {
    return (
      <>
        {header}
        <InlineError message="Your projects didn't load." onRetry={() => void overview.refetch()} />
      </>
    );
  }

  const { items, deleted, shared } = overview.data;
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? items.filter((project) => project.name.toLowerCase().includes(needle))
    : items;

  return (
    <>
      {header}
      {searchParams.get('limit') === 'reached' && (
        <output className="mt-6 block rounded-lg bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground">
          You already have {maxProjects} projects, the most your account can have right now. Delete
          one to start another, or choose a plan for more.
        </output>
      )}
      {items.length === 0 ? (
        <EmptyState
          icon={FolderPlus}
          className="min-h-[60vh] justify-center"
          title="No projects yet"
          description={
            !builderChat
              ? 'Connect your AI and ask it to make your first project.'
              : ownAi
                ? 'Ask your own AI to make one, or describe your business in our chat.'
                : 'Describe your business and the AI drafts your first project.'
          }
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Link to="/onboarding/new" onClick={newProject} className={buttonVariants()}>
                <Plus aria-hidden /> New project
              </Link>
              {startChoices.map((choice) => (
                <Link
                  key={choice.id}
                  to={choice.href(null)}
                  className={buttonVariants({ variant: 'outline' })}
                >
                  <choice.icon aria-hidden /> {choice.listLabel}
                </Link>
              ))}
            </div>
          }
        />
      ) : (
        <>
          {atLimit && (
            <p className="mt-2 text-sm text-muted-foreground">
              You can have up to {maxProjects} projects. Delete one to start another.
            </p>
          )}
          {items.length > 3 && (
            <div className="relative mt-8 max-w-sm">
              <Search
                aria-hidden
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search projects…"
                aria-label="Search projects"
                className="pl-9"
              />
            </div>
          )}
          {shown.length === 0 ? (
            <p className="mt-10 text-sm text-muted-foreground">
              No project called “{query.trim()}”.
            </p>
          ) : (
            <ul className="mt-8 grid gap-x-5 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">
              {shown.map((project) => (
                <SiteCard
                  key={project.id}
                  project={project}
                  onRename={(name) =>
                    rename.mutateAsync({ id: project.id, name }).then(() => undefined)
                  }
                  onDelete={() => setDeleting(project)}
                />
              ))}
            </ul>
          )}
        </>
      )}
      <SharedWithYou items={shared} />
      <RecentlyDeleted
        items={deleted}
        onRestore={(id) => restore.mutate(id)}
        restoring={restore.isPending ? (restore.variables ?? null) : null}
      />
      <DeleteDialog
        project={deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
        onConfirm={async () => {
          if (deleting) {
            await remove.mutateAsync(deleting.id);
            setDeleting(null);
            if (items.length === 1) {
              void navigate('/projects', { replace: true });
            }
          }
        }}
      />
    </>
  );
}
