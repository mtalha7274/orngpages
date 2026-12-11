import type { Project } from '@repo/shared';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { askOwner, can } from '@/features/projects/access';
import { useCanGoLive } from './can-go-live';
import { changesSincePublish, PUBLISH_BUTTON_LABEL, publishButtonState } from './button-state';

// The panel is fetched only once the popover first opens, not bundled into the always-mounted top bar (that pushed
// the dashboard's initial JS over budget).
const PublishPanel = lazy(() =>
  import('./PublishPanel').then((m) => ({ default: m.PublishPanel })),
);

interface PublishButtonProps {
  project: Project;
  className?: string;
}

/** Always "Publish". It opens the Publish popover under it: the address, whether the project is live, how much
 * changed, and one button (EXPERIENCE-PLAN U2.1). It opens when everything is live too, to show the address. */
export function PublishButton({ project, className }: PublishButtonProps) {
  const entitled = useCanGoLive(project);
  const [open, setOpen] = useState(false);
  const [autoStart, setAutoStart] = useState(false);
  // While a publish runs the popover stays open, so its result is seen.
  const [locked, setLocked] = useState(false);
  const state = publishButtonState(project, false);
  const changeCount = changesSincePublish(project);

  // F9.1.3: back from checkout (`?resume=publish`) with an active plan, carry on with the publish.
  const [params, setParams] = useSearchParams();
  const resumePublish = params.get('resume') === 'publish' && entitled;
  // RE-ENGAGEMENT-PLAN RE3: a "Publish my site" email opens the popover (the owner still presses Publish).
  const openFromLink = params.get('open') === 'publish' && state !== 'up-to-date';
  if ((resumePublish || openFromLink) && !open) {
    setOpen(true);
    setAutoStart(resumePublish);
  }
  useEffect(() => {
    if (resumePublish || params.has('open')) {
      const next = new URLSearchParams(params);
      next.delete('resume');
      next.delete('open');
      setParams(next, { replace: true });
    }
  }, [resumePublish, params, setParams]);

  const hint =
    state === 'up-to-date'
      ? 'Your live project is up to date'
      : state === 'update' && changeCount > 0
        ? `${changeCount} change${changeCount === 1 ? '' : 's'} since you last published`
        : undefined;

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next || !locked) {
          setOpen(next);
          if (!next) {
            setAutoStart(false);
          }
        }
      }}
    >
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          className={className}
          title={hint}
          disabled={state === 'publishing'}
        >
          {PUBLISH_BUTTON_LABEL[state]}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        collisionPadding={12}
        className="w-[min(22rem,calc(100vw-1.5rem))] p-4"
      >
        {can(project, 'publish') ? (
          <Suspense fallback={<div className="h-32" />}>
            <PublishPanel
              project={project}
              autoStart={autoStart}
              onClose={() => setOpen(false)}
              onLockChange={setLocked}
            />
          </Suspense>
        ) : (
          // TEAMS-PLAN §3: where a member looks for Publish, it says who turns it on.
          <p className="text-sm text-muted-foreground">
            Only people the owner lets publish can put changes live. Ask {askOwner(project)} to
            publish, or to turn publishing on for you.
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
