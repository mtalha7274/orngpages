import { KeyRequired, useServiceReady } from '@/features/install-keys/KeyRequired';
import type { AiKeyDto, AiTaskSummary, ProjectAiState } from '@repo/shared/app';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ChevronRight, KeyRound, Plus, Sparkles } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { HelpTip } from '@/components/common/HelpTip';
import { InlineError } from '@/components/common/InlineError';
import { SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { formatRelativeTime } from '@/features/agent/format-time';
import { aiQuery } from '@/features/ai/api';
import {
  credits,
  DetailHeader,
  KeyDetail,
  keyName,
  NewKeyDialog,
  StateBadge,
  Stats,
  useKeyUpdate,
} from '@/features/ai/keys';
import { Switch } from '@/features/app/ProductSheet';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { CapabilityOff } from '@/features/capabilities/CapabilityOff';
import { useProject } from '@/features/projects/use-project';
import { toast } from '@/lib/toast';

/**
 * AI-KEYS-PLAN AK7: the project panel's AI. This month, pausing it, the app's tasks (`app/ai.json`) and secret keys
 * for the owner's other tools. The lists show only names and state; a key or a task opens on click (`?key=`,
 * `?task=`), the way Database opens a table. Calm and plain: no model names, no prices per call (AK7.5).
 */
export function Component() {
  const project = useProject();
  if (!(project.capabilities ?? []).includes('ai')) {
    return <CapabilityOff capability="ai" />;
  }
  return <AiPage />;
}

function AiPage() {
  const project = useProject();
  const ai = useQuery(aiQuery(project.id));
  const [params, setParams] = useSearchParams();
  // OPEN-SOURCE-PLAN OS2.2.3: a self-hosted install's AI key.
  const aiReady = useServiceReady('ai');

  if (ai.isPending) return <FullPageSpinner />;
  if (ai.isError) {
    return <InlineError message="AI didn’t load." onRetry={() => void ai.refetch()} />;
  }
  if (!ai.data.available) {
    return (
      <PanelEmpty
        capability="ai"
        title="AI isn’t available yet"
        description="It isn’t switched on on this server. Your app’s tasks are kept for when it is."
      />
    );
  }

  const open = (name: 'key' | 'task', value: string | null) =>
    setParams((previous) => {
      const next = new URLSearchParams(previous);
      next.delete('key');
      next.delete('task');
      if (value) next.set(name, value);
      return next;
    });
  const back = () => open('key', null);
  // A key or task that's gone (revoked, removed from the app) falls back to the lists.
  const key = ai.data.keys.find((entry) => entry.id === params.get('key'));
  const task = ai.data.tasks.find((entry) => entry.name === params.get('task'));

  return (
    <div className="@container flex min-w-0 flex-col">
      <h1 className="sr-only">AI</h1>
      {!aiReady && (
        <KeyRequired service="ai" className="mx-3 mt-3">
          AI inside your app needs an AI key. Until then its tasks and keys answer with an error.
        </KeyRequired>
      )}
      {key ? (
        <KeyDetail key={key.id} aiKey={key} baseUrl={ai.data.baseUrl} onBack={back} />
      ) : task ? (
        <TaskDetail task={task} onBack={back} />
      ) : (
        <>
          <Overview state={ai.data} />
          <Tasks
            tasks={ai.data.tasks}
            error={ai.data.tasksError}
            onOpen={(name) => open('task', name)}
          />
          <Keys state={ai.data} onOpen={(id) => open('key', id)} />
        </>
      )}
    </div>
  );
}

/** AK7.2: this month, and pausing the site's own AI (AK7.4: the site key's pause). */
function Overview({ state }: { state: ProjectAiState }) {
  const update = useKeyUpdate();
  const site = state.keys.find((key) => key.kind === 'site');
  return (
    <SettingsGroup id="ai-overview" title="This month">
      <Stats
        items={[
          {
            label: 'Credits used',
            value: credits(state.month.credits),
            help: 'Your app’s AI runs on our servers and is paid from your credits.',
          },
          { label: 'Calls', value: state.month.calls.toLocaleString('en-US') },
        ]}
      />
      {site && (
        <SettingRow
          label="Pause AI on this site"
          layout="beside"
          description="Your site’s AI features say they’re unavailable and nothing is charged. Keys for other tools keep working."
        >
          <Switch
            label="Pause AI on this site"
            checked={site.paused}
            disabled={update.isPending}
            onChange={(paused) =>
              update.mutate(
                { id: site.id, patch: { paused } },
                { onSuccess: () => toast(paused ? 'AI is paused on your site' : 'AI is back on') },
              )
            }
          />
        </SettingRow>
      )}
    </SettingsGroup>
  );
}

/** A list row that opens a detail: an icon, the name, a quiet state on the right and a chevron. */
function OpenRow({
  icon,
  label,
  state,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  state: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex w-full items-center gap-2.5 px-4 py-3 text-left transition-colors outline-none hover:bg-foreground/[0.02] focus-visible:bg-foreground/[0.03]"
    >
      {icon}
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{label}</span>
      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{state}</span>
      <ChevronRight
        aria-hidden
        className="size-4 shrink-0 text-muted-foreground/70 transition-transform duration-200 group-hover:translate-x-0.5"
      />
    </button>
  );
}

const INPUT_LABELS: Record<AiTaskSummary['inputs'][number], string> = {
  text: 'Text',
  image: 'A photo',
  history: 'The conversation',
};

function accessText(access: AiTaskSummary['access']): string {
  if (access === 'everyone') return 'Everyone';
  if (access === 'signed-in') return 'Signed-in visitors';
  return access.roles.join(', ');
}

function joinWords(words: string[]): string {
  return words.length > 1
    ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)?.toLowerCase()}`
    : (words[0] ?? '');
}

/** `describe-product` or `describeProduct` as "Describe product". */
function taskTitle(name: string): string {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[-_]+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const callsText = (calls: number) =>
  `${calls.toLocaleString('en-US')} ${calls === 1 ? 'call' : 'calls'}`;

/** AK7.2: the app's tasks, as `app/ai.json` declares them. Each opens on click. */
function Tasks({
  tasks,
  error,
  onOpen,
}: {
  tasks: AiTaskSummary[];
  error: string | null;
  onOpen: (name: string) => void;
}) {
  return (
    <SettingsGroup id="ai-tasks" title="Tasks">
      {error && (
        <p className="flex items-start gap-2 px-4 py-3 text-[13px] text-muted-foreground">
          <AlertTriangle aria-hidden className="mt-0.5 size-3.5 shrink-0 text-amber-600" />
          <span>
            Your app’s AI tasks are off until this is fixed: {error} Ask in the chat to fix it.
          </span>
        </p>
      )}
      {tasks.length === 0 && !error ? (
        <p className="px-4 py-3.5 text-[13px] text-pretty text-muted-foreground">
          No AI tasks yet. Ask in the chat to add one.
        </p>
      ) : (
        tasks.map((task) => (
          <OpenRow
            key={task.name}
            icon={<Sparkles aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
            label={taskTitle(task.name)}
            state={callsText(task.calls)}
            onClick={() => onOpen(task.name)}
          />
        ))
      )}
    </SettingsGroup>
  );
}

/** One task, opened from the list: who can use it, what it takes and gives back, its calls this month. */
function TaskDetail({ task, onBack }: { task: AiTaskSummary; onBack: () => void }) {
  return (
    <div className="flex flex-col motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in motion-safe:slide-in-from-right-2">
      <DetailHeader onBack={onBack} title={taskTitle(task.name)} />
      <div>
        <SettingsGroup id="ai-task" title="Details">
          <SettingRow label="Who can use it" layout="beside">
            <span className="text-[13px] text-muted-foreground">{accessText(task.access)}</span>
          </SettingRow>
          <SettingRow
            label="Takes"
            layout="beside"
            description="Visitors fill these in. The instructions stay on our servers."
          >
            <span className="text-[13px] text-muted-foreground">
              {joinWords(task.inputs.map((input) => INPUT_LABELS[input]))}
            </span>
          </SettingRow>
          <SettingRow label="Answers with" layout="beside">
            <span className="text-[13px] text-muted-foreground">
              {task.output === 'fields' ? 'Fields' : 'Text'}
            </span>
          </SettingRow>
          <SettingRow label="Calls this month" layout="beside">
            <span className="text-[13px] text-muted-foreground tabular-nums">
              {task.calls.toLocaleString('en-US')}
            </span>
          </SettingRow>
        </SettingsGroup>
      </div>
    </div>
  );
}

function keyState(key: AiKeyDto): ReactNode {
  if (key.paused) return <StateBadge>Paused</StateBadge>;
  return key.lastUsedAt ? `Used ${formatRelativeTime(key.lastUsedAt)}` : 'Not used yet';
}

/** AK7.2, AK7.3: the site's own key first, then the secret keys for other tools. Each opens on click. */
function Keys({ state, onOpen }: { state: ProjectAiState; onOpen: (id: string) => void }) {
  const [creating, setCreating] = useState(false);
  const secret = state.keys.filter((key) => key.kind === 'secret');
  const site = state.keys.find((key) => key.kind === 'site');
  const full = secret.length >= state.keysLimit;
  const listed = site ? [site, ...secret] : secret;
  return (
    <SettingsGroup id="ai-keys" title="Keys">
      {listed.map((key) => (
        <OpenRow
          key={key.id}
          icon={<KeyRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
          label={keyName(key)}
          state={keyState(key)}
          onClick={() => onOpen(key.id)}
        />
      ))}
      <div className="flex items-center justify-between gap-4 px-4 py-3">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
          {secret.length === 0 ? 'No keys yet' : `${secret.length} of ${state.keysLimit} keys`}
          <HelpTip label="Keys">
            {full
              ? `A project can have ${state.keysLimit} keys. Revoke one to make another.`
              : 'A key lets another tool (Zapier, a script, another server) use the same AI on your credits. Never put one in a browser or your site’s code.'}
          </HelpTip>
        </span>
        <Button size="sm" variant="outline" disabled={full} onClick={() => setCreating(true)}>
          <Plus aria-hidden />
          New key
        </Button>
      </div>
      <NewKeyDialog open={creating} onOpenChange={setCreating} baseUrl={state.baseUrl} />
    </SettingsGroup>
  );
}
