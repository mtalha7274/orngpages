import { BILLING_ERROR_CODES, MICROS_PER_CREDIT } from '@repo/shared/plans';
import type { Project, SiteTemplateSummary } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { InlineError } from '@/components/common/InlineError';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { ShellCard } from '@/features/app-shell/AppShell';
import { SidebarOpenButton } from '@/features/app-shell/SidebarToggle';
import { useCreditBalance } from '@/edition/registry';
import { createNewProject } from '@/features/onboarding/loaders';
import { useProject } from '@/features/projects/use-project';
import { applyTemplate, templatesQuery } from '@/features/templates/api';
import { TemplateGallery } from '@/features/templates/components/TemplateGallery';
import {
  creditsLabel,
  TemplatePreviewDialog,
} from '@/features/templates/components/TemplatePreviewDialog';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { useBuilderChat } from '@/features/auth/hooks';

const UNTITLED = 'Untitled project';

/**
 * docs/TEMPLATES-PLAN.md: start a new site from a ready-made design instead of the AI's first build. The owner
 * previews a template, adds their business name and pays the template's price; the builder then opens on it, and
 * the AI edits it like any other site. `?template=<slug>` opens that template's preview (from the landing page).
 */
export function Component() {
  const project = useProject();
  // MCP-FIRST-PLAN MF2.2: no templates while the AI chat is off for this account.
  return useBuilderChat() ? (
    <TemplatesPage project={project} />
  ) : (
    <Navigate to={`/projects/${project.id}`} replace />
  );
}

/**
 * The gallery, for a project not started yet, or (PLAN-MODE-PLAN PM6, `/onboarding/templates`) for one that doesn't
 * exist yet: it's created when a template is used, so browsing leaves nothing behind.
 */
export function TemplatesPage({ project }: { project: Project | null }) {
  const templates = useQuery(templatesQuery());
  const [searchParams, setSearchParams] = useSearchParams();
  const [choosing, setChoosing] = useState<SiteTemplateSummary | null>(null);

  const items = templates.data?.items ?? [];
  const started = Boolean(project?.intakeCompletedAt);
  const back = !project
    ? '/projects'
    : started
      ? `/projects/${project.id}`
      : `/projects/${project.id}/start`;
  const previewSlug = searchParams.get('template');
  const previewing = items.find((item) => item.slug === previewSlug) ?? null;
  const setPreviewing = (template: SiteTemplateSummary | null) =>
    setSearchParams(template ? { template: template.slug } : {}, { replace: true });

  return (
    // A card beside the sidebar (BU7); a project not started yet keeps its way back to its first chat.
    <ShellCard>
      <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center gap-1 bg-background/85 px-3 backdrop-blur-md">
        <SidebarOpenButton />
        {project && (
          <Button asChild variant="ghost" size="sm">
            <Link to={back}>
              <ArrowLeft aria-hidden />
              Back
            </Link>
          </Button>
        )}
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pt-2 pb-8 sm:px-8 sm:pb-12">
        <div className="max-w-2xl">
          <h1 className="text-xl font-semibold">Start from a template</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Pick a finished design for your trade, then change anything you like.
          </p>
        </div>

        {started ? (
          <div className="mt-8 rounded-2xl border bg-card p-5">
            <p className="font-medium">This project has already been started.</p>
            <p className="mt-1 text-sm text-muted-foreground">
              Templates are for new projects, so nothing on this one gets replaced.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link to="/onboarding/templates" className={buttonVariants()}>
                Start a new project from a template
              </Link>
              <Link to={back} className={buttonVariants({ variant: 'outline' })}>
                Back to this project
              </Link>
            </div>
          </div>
        ) : templates.isError ? (
          <div className="mt-10">
            <InlineError
              message="The templates didn't load."
              onRetry={() => void templates.refetch()}
            />
          </div>
        ) : (
          <TemplateGallery items={items} pending={templates.isPending} onPreview={setPreviewing} />
        )}
      </main>
      <TemplatePreviewDialog
        template={started ? null : previewing}
        onClose={() => setPreviewing(null)}
        onUse={setChoosing}
      />
      <UseTemplateDialog
        projectId={project?.id ?? null}
        defaultName={!project || project.name === UNTITLED ? '' : project.name}
        template={choosing}
        onClose={() => setChoosing(null)}
      />
    </ShellCard>
  );
}

function UseTemplateDialog({
  projectId,
  defaultName,
  template,
  onClose,
}: {
  /** Null on `/onboarding/templates`: the project is made when the template is used. */
  projectId: string | null;
  defaultName: string;
  template: SiteTemplateSummary | null;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const credits = useCreditBalance();
  const [name, setName] = useState(defaultName);
  // A retry after a failed apply uses the project the first try made.
  const created = useRef<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      const id = projectId ?? created.current ?? (await createNewProject(queryClient)).id;
      created.current = id;
      return applyTemplate(id, { templateSlug: template!.slug, businessName: name.trim() });
    },
    onSuccess: async (project) => {
      queryClient.setQueryData(queryKeys.project(project.id), project);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.projects() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.projectOverview() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.credits() }),
        queryClient.invalidateQueries({ queryKey: queryKeys.code(project.id) }),
      ]);
      void navigate(`/projects/${project.id}`);
    },
  });

  const price = template?.priceCredits ?? 0;
  const balance = credits.data ? credits.data.total / MICROS_PER_CREDIT : null;
  const short = Boolean(credits.data?.enforced) && balance !== null && balance < price;
  const outOfCredits =
    short ||
    (isApiError(mutation.error) &&
      mutation.error.code === BILLING_ERROR_CODES.INSUFFICIENT_CREDITS);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() && !outOfCredits) {
      mutation.mutate();
    }
  };

  return (
    <Dialog
      open={Boolean(template)}
      onOpenChange={(open) => {
        if (!open && !mutation.isPending) {
          onClose();
          mutation.reset();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Use {template?.name}</DialogTitle>
            <DialogDescription>
              We'll put your business name in, then open the editor. Sample text, prices and reviews
              are marked so you can swap in your own.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor="template-business-name" className="text-sm font-medium">
              Business name
            </label>
            <Input
              id="template-business-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Rosa's Kitchen"
              maxLength={80}
              required
            />
          </div>
          <div className="rounded-xl bg-muted/60 px-4 py-3 text-sm">
            <div className="flex justify-between">
              <span>Template</span>
              <span className="font-medium">{creditsLabel(price)}</span>
            </div>
            {balance !== null && (
              <div className="mt-1 flex justify-between text-muted-foreground">
                <span>Your balance</span>
                <span>{creditsLabel(Math.max(0, balance))}</span>
              </div>
            )}
          </div>
          {outOfCredits ? (
            <p className="rounded-xl bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground">
              You need {creditsLabel(price)} for this template.{' '}
              <Link to="/billing" className="font-medium underline">
                Top up credits
              </Link>
            </p>
          ) : (
            mutation.isError && (
              <p className="text-sm text-destructive">
                {isApiError(mutation.error) && mutation.error.status !== 0
                  ? mutation.error.message
                  : "That didn't work. Please try again."}
              </p>
            )
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={mutation.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || outOfCredits || mutation.isPending}>
              {mutation.isPending
                ? 'Setting up your project…'
                : `Use template · ${creditsLabel(price)}`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
