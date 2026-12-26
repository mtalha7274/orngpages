import {
  type GitHubAccessHoldDto,
  type GitHubBlockedHoldDto,
  type GitHubConflictHoldDto,
  type GitHubLinkDto,
  type GitHubProjectDto,
  type GitHubResolveRequest,
  PRODUCT_NAME,
} from '@repo/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { githubKeys, resolvePull } from './api';
import { EaseIn } from './EaseIn';
import { errorMessage } from './GitHubError';

export type PullHoldDto = GitHubConflictHoldDto | GitHubBlockedHoldDto | GitHubAccessHoldDto;
type Side = 'github' | 'ours';

const SIDES: { side: Side; label: string }[] = [
  { side: 'github', label: "Use GitHub's version" },
  { side: 'ours', label: `Keep ${PRODUCT_NAME}'s version` },
];

const CHANGE: Record<GitHubConflictHoldDto['files'][number]['change'], string | null> = {
  both: null,
  deleted_on_github: 'Deleted on GitHub, changed here',
  deleted_here: 'Deleted here, changed on GitHub',
};

interface HoldProps<H extends PullHoldDto> {
  hold: H;
  message: string;
  busy: boolean;
  answer: (body: GitHubResolveRequest) => void;
}

/**
 * GC11.5 to GC11.7: work on GitHub that waits for the owner, with its way out. Nothing comes in or goes out until they
 * answer. Render it with the commit as its `key`: choices never carry over to another one.
 */
export function PullHold({
  projectId,
  link,
  hold,
  onAnswered,
}: {
  projectId: string;
  link: GitHubLinkDto;
  hold: PullHoldDto;
  onAnswered: (state: GitHubProjectDto) => void;
}) {
  const queryClient = useQueryClient();
  const resolve = useMutation({
    mutationFn: (body: GitHubResolveRequest) => resolvePull(projectId, body),
    meta: { suppressErrorToast: true },
    onSuccess: onAnswered,
    // Something changed meanwhile: the card shows what's asked now.
    onError: () => queryClient.invalidateQueries({ queryKey: githubKeys.state(projectId) }),
  });
  const shared = {
    message: link.lastError ?? '',
    busy: resolve.isPending || link.pending,
    answer: resolve.mutate,
  };
  return (
    <EaseIn className="space-y-3">
      {hold.kind === 'conflict' ? (
        <Conflict {...shared} hold={hold} />
      ) : hold.kind === 'pull_blocked' ? (
        <Blocked {...shared} hold={hold} />
      ) : (
        <Access {...shared} hold={hold} />
      )}
      {resolve.error && (
        <p role="alert" className="text-destructive">
          {errorMessage(resolve.error)}
        </p>
      )}
    </EaseIn>
  );
}

function Conflict({ hold, message, busy, answer }: HoldProps<GitHubConflictHoldDto>) {
  const [choices, setChoices] = useState<Record<string, Side>>({});
  const paths = hold.files.map((file) => file.path);
  const complete = paths.every((path) => choices[path]);
  const everyFile = (side: Side) => Object.fromEntries(paths.map((path) => [path, side]));
  return (
    <>
      <p className="break-words text-foreground/85">{message}</p>
      {paths.length > 1 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {SIDES.map(({ side, label }) => (
            <button
              key={side}
              type="button"
              disabled={busy}
              onClick={() => setChoices(everyFile(side))}
              className="text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:opacity-50"
            >
              {label} for all
            </button>
          ))}
        </div>
      )}
      <ul aria-label="Files changed on both sides" className="space-y-3">
        {hold.files.map(({ path, change }) => (
          <li key={path}>
            <fieldset disabled={busy} className="min-w-0 space-y-1.5">
              <legend className="max-w-full font-mono text-xs break-all">{path}</legend>
              {CHANGE[change] && <p className="text-xs text-muted-foreground">{CHANGE[change]}</p>}
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {SIDES.map(({ side, label }) => (
                  <label
                    key={side}
                    className={cn(
                      'relative flex min-h-9 cursor-pointer items-center rounded-lg border px-3 py-1.5 text-xs transition-colors duration-200 has-focus-visible:ring-2 has-focus-visible:ring-ring motion-reduce:transition-none',
                      choices[path] === side
                        ? 'border-foreground/50 bg-foreground/[0.06] text-foreground'
                        : 'border-foreground/12 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    <input
                      type="radio"
                      name={`github-conflict-${path}`}
                      className="sr-only"
                      checked={choices[path] === side}
                      onChange={() => setChoices({ ...choices, [path]: side })}
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
          </li>
        ))}
      </ul>
      <Button
        size="sm"
        disabled={!complete || busy}
        onClick={() => answer({ kind: 'conflict', headSha: hold.headSha, files: choices })}
      >
        {busy && <Loader2 className="animate-spin" />}
        Sync with these
      </Button>
    </>
  );
}

function Blocked({ hold, message, busy, answer }: HoldProps<GitHubBlockedHoldDto>) {
  const { commit, file, line } = hold;
  return (
    <>
      <p className="break-words text-foreground/85">{message}</p>
      <div className="space-y-1 rounded-lg bg-foreground/[0.04] px-3 py-2 text-xs">
        {file && (
          <p className="font-mono break-all">
            {file}
            {line !== null && `, line ${line}`}
          </p>
        )}
        <p className="break-words whitespace-pre-line text-foreground/85">{hold.message}</p>
        {commit && (
          <p className="break-words text-muted-foreground">
            <a href={commit.url} target="_blank" rel="noreferrer" className="hover:underline">
              {commit.message}
            </a>{' '}
            by {commit.author}
          </p>
        )}
      </div>
      <Replace busy={busy} onReplace={() => answer({ kind: 'replace', headSha: hold.headSha })} />
    </>
  );
}

function Access({ hold, message, busy, answer }: HoldProps<GitHubAccessHoldDto>) {
  return (
    <>
      <p className="break-words text-foreground/85">{message}</p>
      <ul aria-label="What changes" className="list-disc space-y-0.5 pl-4 text-foreground/85">
        {hold.details.map((detail) => (
          <li key={detail}>{detail}</li>
        ))}
      </ul>
      <Replace
        busy={busy}
        onReplace={() => answer({ kind: 'replace', headSha: hold.headSha })}
        before={
          <Button
            size="sm"
            disabled={busy}
            onClick={() => answer({ kind: 'access', key: hold.key })}
          >
            {busy && <Loader2 className="animate-spin" />}
            Let it in
          </Button>
        }
      />
    </>
  );
}

/** GC11.6: this project's version back on top, asked twice: the other work leaves the branch's latest state. */
function Replace({
  busy,
  onReplace,
  before,
}: {
  busy: boolean;
  onReplace: () => void;
  before?: ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        {before}
        <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(true)}>
          Replace with {PRODUCT_NAME}&apos;s version
        </Button>
      </div>
    );
  }
  return (
    <EaseIn className="space-y-2">
      <p className="text-foreground/85">
        This adds a commit that puts your site here back on top. The other work stays in the
        repository&apos;s history.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="destructive" disabled={busy} onClick={onReplace}>
          {busy && <Loader2 className="animate-spin" />}
          Replace
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
          Cancel
        </Button>
      </div>
    </EaseIn>
  );
}
