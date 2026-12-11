import type { ExportPackageResponse, PackageJobDto } from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, LoaderCircle } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { CopyButton } from '@/components/common/CopyButton';
import { InlineError } from '@/components/common/InlineError';
import { SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Progress } from '@/components/ui/progress';
import { useCurrentUser } from '@/features/auth/hooks';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  downloadExport,
  projectExportsKey,
  projectExportsQuery,
  startExport,
  startGoogleReauthFor,
} from './api';

export const PROJECT_EXPORT_ANCHOR = 'move';

/** Opens and closes by easing its height (never a jump). */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div
      inert={!open}
      className={cn(
        'grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none',
        open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0',
      )}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/** One export in the list: progress while it's made, then Download until the file is removed a day later. */
export function PackageJobRow({ job, action }: { job: PackageJobDto; action?: ReactNode }) {
  const working = job.status === 'queued' || job.status === 'working' || job.status === 'uploading';
  const percent = job.total ? Math.round(((job.done ?? 0) / job.total) * 100) : null;
  return (
    <li className="flex flex-col gap-2 px-4 py-3 transition-opacity duration-300 motion-reduce:transition-none starting:opacity-0">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="truncate text-[13px] font-medium">{job.projectName ?? job.fileName}</p>
          <p className="text-xs text-muted-foreground">
            {working
              ? (job.step ?? 'Waiting to start')
              : job.status === 'done'
                ? `${job.direction === 'export' ? 'Ready' : 'Imported'} · ${when(job.createdAt)}${job.people ? ' · encrypted, with customers’ data' : ''}`
                : job.status === 'expired'
                  ? 'Removed after a day. Export again for a new file.'
                  : job.status === 'cancelled'
                    ? 'Cancelled'
                    : 'Didn’t finish'}
          </p>
        </div>
        {working ? (
          <LoaderCircle
            aria-hidden
            className="size-4 shrink-0 animate-spin text-muted-foreground"
          />
        ) : (
          action
        )}
      </div>
      <Fold open={working && percent !== null}>
        <Progress value={percent ?? 0} aria-label="Progress" />
      </Fold>
      {job.error && <p className="text-xs text-destructive">{job.error}</p>}
      {job.notes.length > 0 && (
        <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
          {job.notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </li>
  );
}

/**
 * SELF-HOSTED-TO-HOSTED OS6.1, OS6.2, OS6.17: the whole project as one file, to import into another account or
 * another install. With customers' data, the file is encrypted with a passphrase shown once, and the owner confirms
 * with their password (or a fresh Google sign-in) first.
 */
export function ProjectPackageSettings({ projectId }: { projectId: string }) {
  const client = useQueryClient();
  const user = useCurrentUser();
  const [params, setParams] = useSearchParams();
  // Back from a Google sign-in that confirmed it's the owner (S11).
  const confirmedWithGoogle = params.get('export') === '1';
  const withGoogle = user?.hasPassword === false;
  const [people, setPeople] = useState(confirmedWithGoogle);
  const [password, setPassword] = useState('');
  const [passphrase, setPassphrase] = useState<string | null>(null);
  const list = useQuery(projectExportsQuery(projectId));

  const start = useMutation({
    mutationFn: () =>
      startExport(projectId, {
        includePeople: people,
        ...(people && !withGoogle ? { password } : {}),
      }),
    meta: { suppressErrorToast: true },
    onSuccess: (response: ExportPackageResponse) => {
      setPassword('');
      if (response.passphrase) setPassphrase(response.passphrase);
      if (confirmedWithGoogle) {
        params.delete('export');
        setParams(params, { replace: true });
      }
      void client.invalidateQueries({ queryKey: projectExportsKey(projectId) });
    },
  });
  const reauth = useMutation({
    mutationFn: () => startGoogleReauthFor(`/projects/${projectId}/settings?export=1`),
    onSuccess: ({ url }) => window.location.assign(url),
  });
  const download = useMutation({
    mutationFn: downloadExport,
    meta: { suppressErrorToast: true },
    onError: (error) =>
      toast.error(isApiError(error) ? error.message : 'The download didn’t start.'),
  });

  const needsGoogle = people && withGoogle && !confirmedWithGoogle;
  const canStart =
    !start.isPending && (!people || (withGoogle ? confirmedWithGoogle : password.length > 0));
  const problem =
    start.error && isApiError(start.error)
      ? start.error.message
      : start.error
        ? 'That didn’t start. Please try again.'
        : null;

  return (
    <SettingsGroup
      id={PROJECT_EXPORT_ANCHOR}
      title="Move to another install"
      description="The whole project in one file (code, pages, photos, settings), to import into another account or another install. Domains, payments and chats stay here."
    >
      <SettingRow
        label="Include customers’ data"
        description="Leads, records, visitors’ accounts and their uploads. The file is then locked with a passphrase."
        htmlFor="export-people"
        layout="beside"
      >
        <input
          id="export-people"
          type="checkbox"
          className="size-4 accent-primary"
          checked={people}
          onChange={(event) => setPeople(event.target.checked)}
        />
      </SettingRow>
      <Fold open={people && !withGoogle}>
        <SettingRow
          label="Your password"
          htmlFor="export-password"
          description="To confirm it’s you."
        >
          <Input
            id="export-password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="@lg:max-w-60"
          />
        </SettingRow>
      </Fold>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        {needsGoogle ? (
          <Button
            type="button"
            variant="outline"
            disabled={reauth.isPending}
            onClick={() => reauth.mutate()}
          >
            Confirm with Google
          </Button>
        ) : (
          <Button type="button" disabled={!canStart} onClick={() => start.mutate()}>
            {start.isPending && <LoaderCircle aria-hidden className="animate-spin" />}
            Export project
          </Button>
        )}
        {people && confirmedWithGoogle && withGoogle && (
          <span className="text-xs text-muted-foreground">Confirmed with Google.</span>
        )}
        {problem && <p className="w-full text-xs text-destructive">{problem}</p>}
      </div>
      <Fold open={passphrase !== null}>
        <div className="mx-4 mb-3 flex flex-col gap-2 rounded-lg bg-warning-soft px-4 py-3 text-warning-soft-foreground">
          <p className="text-[13px] font-medium">Save this passphrase now</p>
          <p className="text-xs">
            It’s shown only once. Nobody, us included, can open the file without it; you’ll enter it
            when you import.
          </p>
          <div className="flex items-center gap-2">
            <code className="rounded bg-background px-2 py-1 font-mono text-sm tracking-wide text-foreground select-all">
              {passphrase}
            </code>
            {passphrase && <CopyButton value={passphrase} />}
          </div>
          <Button
            type="button"
            size="xs"
            variant="ghost"
            className="self-start"
            onClick={() => setPassphrase(null)}
          >
            I saved it
          </Button>
        </div>
      </Fold>
      {list.isError ? (
        <div className="px-4 py-3">
          <InlineError message="Your exports didn’t load." onRetry={() => void list.refetch()} />
        </div>
      ) : (
        (list.data?.length ?? 0) > 0 && (
          <ul className="divide-y divide-border border-t border-border">
            {list.data!.map((job) => (
              <PackageJobRow
                key={job.id}
                job={job}
                action={
                  job.status === 'done' ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={download.isPending}
                      onClick={() => download.mutate(job.id)}
                    >
                      <Download aria-hidden /> Download
                    </Button>
                  ) : undefined
                }
              />
            ))}
          </ul>
        )
      )}
    </SettingsGroup>
  );
}
