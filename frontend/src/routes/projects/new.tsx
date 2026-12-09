import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { DropOverlay, useFileDrop } from '@/features/agent/components/FileDrop';
import { useNavigate } from 'react-router';
import { toast } from '@/lib/toast';
import {
  Composer,
  type ComposerHandle,
  type ComposerSubmit,
} from '@/features/agent/components/Composer';
import { InlineError } from '@/components/common/InlineError';
import { ShimmerText } from '@/components/common/ShimmerText';
import { useBuilderChat, useHasFeature } from '@/features/auth/hooks';
import { completeIntake } from '@/features/projects/api';
import { queryKeys } from '@/lib/api/query-keys';
import { createNewProject, limitReached } from '@/features/onboarding/loaders';
import { startFromPrompt } from '@/features/onboarding/start-from-prompt';
import { StartEmptyState, StartShell } from './start';

/**
 * PLAN-MODE-PLAN PM6: "New project" before there is one. The screen looks like the new project's chat, but nothing is
 * created until the owner sends their first message; then the project is made and its chat sends that message
 * (`startFromPrompt`, the landing page's way in). Images attached here are held and uploaded once the project exists;
 * text files go with that first message (FA1.5).
 * Leaving without typing leaves nothing behind.
 */
export function Component() {
  // MCP-FIRST-PLAN MF9.3 (you, 2026-12-06): with the AI chat off there's nothing to describe here: the owner tells
  // their own AI. New project makes the project and opens the builder, where the connect cards are.
  return useBuilderChat() ? <Describe /> : <OpenNewProject />;
}

/**
 * MF9.3: makes the project, marks it started (as "Open the builder" did) and opens the builder. Once only, even when
 * React runs the effect twice in development.
 */
function OpenNewProject() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const started = useRef(false);
  const [failed, setFailed] = useState(false);

  const open = async () => {
    setFailed(false);
    try {
      const project = await createNewProject(queryClient);
      await completeIntake(project.id);
      await queryClient.invalidateQueries({ queryKey: queryKeys.project(project.id), exact: true });
      void navigate(`/projects/${project.id}`, { replace: true });
    } catch (error) {
      if (limitReached(error)) {
        void navigate('/projects?limit=reached', { replace: true });
        return;
      }
      setFailed(true);
    }
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void open();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <StartShell>
      <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
        {failed ? (
          <InlineError message="Your project didn't open." onRetry={() => void open()} />
        ) : (
          <ShimmerText>Setting up your project</ShimmerText>
        )}
      </div>
    </StartShell>
  );
}

/** The new project screen while the AI chat is on: describe the business, and the AI starts building. */
function Describe() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraft] = useState('');
  const [starting, setStarting] = useState(false);
  const composer = useRef<ComposerHandle>(null);
  const drop = useFileDrop((files) => composer.current?.addFiles(files));
  const canClone = useHasFeature('clone');
  // CN1.1: Clone needs a project for its page, so it's made when it's picked.
  const [opening, setOpening] = useState<'clone' | null>(null);

  const openWith = async (page: 'clone') => {
    if (starting || opening) {
      return;
    }
    setOpening(page);
    try {
      const project = await createNewProject(queryClient);
      void navigate(`/projects/${project.id}/${page}`, { replace: true });
    } catch (error) {
      setOpening(null);
      if (limitReached(error)) {
        void navigate('/projects?limit=reached');
        return;
      }
      toast.error("That didn't open. Please try again.");
    }
  };

  const submit = async ({ text, files, textFiles }: ComposerSubmit) => {
    if (starting) {
      return;
    }
    setStarting(true);
    try {
      void navigate(await startFromPrompt(queryClient, text, files, textFiles), { replace: true });
    } catch (error) {
      setStarting(false);
      setDraft(text);
      if (limitReached(error)) {
        void navigate('/projects?limit=reached');
        return;
      }
      toast.error("Your project didn't start. Please try again.");
    }
  };

  return (
    <StartShell>
      {/* Images and text files dropped anywhere on the screen attach, as in the chat (FA1.3). */}
      <div className="relative flex min-h-0 flex-1 flex-col" {...drop.handlers}>
        {drop.dragging && <DropOverlay />}
        <StartEmptyState
          templatesHref="/onboarding/templates"
          clone={
            canClone
              ? { onClick: () => void openWith('clone'), pending: opening === 'clone' }
              : null
          }
        />
        <Composer
          ref={composer}
          working={false}
          budgetExceededUntil={null}
          sectionRefs={[]}
          onRemoveSectionRef={() => undefined}
          onSubmit={(input) => void submit(input)}
          ready={!starting}
          onStop={() => undefined}
          value={draft}
          onValueChange={setDraft}
          deferUploads
          placeholder="Describe your business…"
        />
      </div>
    </StartShell>
  );
}
