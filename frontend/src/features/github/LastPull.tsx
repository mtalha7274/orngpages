import type { GitHubPullDto } from '@repo/shared';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { formatRelativeTime } from '@/features/agent/format-time';
import { cn } from '@/lib/utils';
import { EaseIn, Fold } from './EaseIn';

const count = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function summary(pull: GitHubPullDto): string {
  const commits = pull.total ? count(pull.total, 'commit') : 'Commits';
  return pull.files.length
    ? `${commits} came in, ${count(pull.files.length, 'file')} changed`
    : `${commits} came in, nothing changed here`;
}

/** GC10.8: what the last pull brought into the draft: commits, files, and what didn't come in and why. */
export function LastPull({ pull }: { pull: GitHubPullDto }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const more = pull.total - pull.commits.length;
  return (
    <EaseIn className="space-y-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 text-left"
      >
        <span className="min-w-0 flex-1">
          <span className="text-foreground/85">{summary(pull)}</span>{' '}
          <span className="text-xs text-muted-foreground">
            {formatRelativeTime(pull.at).toLowerCase()}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 text-muted-foreground transition-transform duration-300 motion-reduce:transition-none',
            open && 'rotate-180',
          )}
        />
      </button>
      {pull.secretFiles.length > 0 && (
        <p className="break-words text-amber-700 dark:text-amber-400">
          {pull.secretFiles.join(', ')}{' '}
          {pull.secretFiles.length === 1 ? 'looks like it contains' : 'look like they contain'} a
          secret key. Move it to Secrets, and replace the key: it stays in the repository&apos;s
          history.
        </p>
      )}
      <Fold open={open} id={id}>
        <div className="space-y-3 pt-1 text-xs text-muted-foreground">
          {pull.commits.length > 0 && (
            <ul aria-label="Commits" className="space-y-1">
              {pull.commits.toReversed().map((commit) => (
                <li key={commit.sha} className="break-words">
                  <a
                    href={commit.url}
                    target="_blank"
                    rel="noreferrer"
                    className="text-foreground/85 hover:underline"
                  >
                    {commit.message}
                  </a>{' '}
                  by {commit.author}
                </li>
              ))}
              {more > 0 && <li>and {more} more</li>}
            </ul>
          )}
          {pull.files.length > 0 && (
            <div className="space-y-1">
              <p>Changed in your draft, as one change you can undo:</p>
              <ul aria-label="Changed files" className="space-y-0.5 font-mono break-all">
                {pull.files.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            </div>
          )}
          {pull.ignored.length > 0 && (
            <div className="space-y-1">
              <p>These didn&apos;t come in:</p>
              <ul aria-label="Ignored files" className="space-y-0.5">
                {pull.ignored.map(({ path, reason }) => (
                  <li key={path} className="break-words">
                    <span className="font-mono break-all">{path}</span>: {reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </Fold>
    </EaseIn>
  );
}
