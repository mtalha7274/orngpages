import type { DataHomeDto, DataLinkResult } from '@repo/shared/app';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { InlineError } from '@/components/common/InlineError';
import { SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/errors';
import { dataHomeQuery, useLinkDataHome, useUnlinkDataHome } from './api';

const message = (error: unknown) =>
  isApiError(error) ? error.message : "That didn't save. Please try again.";

const SHARED =
  'Its records, visitor accounts and sign-in settings, files and live updates. Pages, look, domain, keys and the store stay separate. Changes to the data setup made in either project reach both.';

const projectLink = (id: string, name: string) => (
  <Link to={`/projects/${id}/settings#data`} className="font-medium underline underline-offset-2">
    {name}
  </Link>
);

/** What linking changed, in one line. */
export function linkedSummary(result: DataLinkResult, homeName: string): string {
  const kept =
    result.hiddenRecords > 0
      ? ` Its own ${result.hiddenRecords} record${result.hiddenRecords === 1 ? ' is' : 's are'} kept, hidden while it uses ${homeName}'s data.`
      : '';
  const replaced =
    result.replaced.length > 0 ? ` Its own data setup was replaced (it's in the history).` : '';
  return `Now uses the data of ${homeName}.${kept}${replaced}`;
}

/**
 * SHARED-DATA-PLAN SD6: Settings, Data. Whether this project uses its own data or another project's (a staff dashboard
 * on a booking app's records, for example), and switching between the two. SD10: with our own database off, only for
 * projects already linked; nothing shows until that's known.
 */
export function DataHomeSettings({ projectId }: { projectId: string }) {
  const query = useQuery(dataHomeQuery(projectId));
  // What the last link changed: shown after the section switches to "Uses the data of …".
  const [notice, setNotice] = useState<string | null>(null);
  const { data } = query;
  if (!data ? !query.isError : !data.offered && !data.home && data.linked.length === 0) return null;
  return (
    <SettingsGroup
      id="data"
      title="Data"
      description="Two projects in your account can share one set of data: the same records, visitor accounts and files, on two sites."
    >
      {query.isError ? (
        <div className="px-4 py-3.5">
          <InlineError message="Data settings didn't load." onRetry={() => void query.refetch()} />
        </div>
      ) : data?.home ? (
        <Linked projectId={projectId} home={data.home} onUnlinked={() => setNotice(null)} />
      ) : (
        data && <Own projectId={projectId} state={data} onLinked={setNotice} />
      )}
      {notice && (
        <output className="block px-4 pb-3.5 text-xs text-muted-foreground">{notice}</output>
      )}
    </SettingsGroup>
  );
}

function Linked({
  projectId,
  home,
  onUnlinked,
}: {
  projectId: string;
  home: { id: string; name: string };
  onUnlinked: () => void;
}) {
  const unlink = useUnlinkDataHome(projectId);
  const [confirm, setConfirm] = useState(false);
  return (
    <SettingRow
      label="Where the data lives"
      description="Records, visitor accounts and files shown here are that project's."
      layout="stacked"
    >
      <div className="flex flex-col gap-2.5 text-[13px]">
        <p>Uses the data of {projectLink(home.id, home.name)}.</p>
        <div>
          <Button type="button" size="sm" variant="outline" onClick={() => setConfirm(true)}>
            Use its own data
          </Button>
        </div>
        {unlink.isError && (
          <p role="alert" className="text-xs text-destructive">
            {message(unlink.error)}
          </p>
        )}
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Use this project's own data?"
        confirmLabel="Use its own data"
        description={`It keeps its copy of the data setup, and any records it had before come back. ${home.name} and its data don't change.`}
        onConfirm={async () => {
          await unlink.mutateAsync(home.id);
          onUnlinked();
        }}
      />
    </SettingRow>
  );
}

function Own({
  projectId,
  state,
  onLinked,
}: {
  projectId: string;
  state: DataHomeDto;
  onLinked: (notice: string) => void;
}) {
  const link = useLinkDataHome(projectId);
  const [choice, setChoice] = useState('');
  const [confirm, setConfirm] = useState(false);
  const chosen = state.candidates.find((candidate) => candidate.id === choice) ?? null;
  return (
    <>
      {state.linked.length > 0 && (
        <SettingRow label="Used by" layout="stacked">
          <ul className="flex flex-col gap-1 text-[13px]">
            {state.linked.map((project) => (
              <li key={project.id}>{projectLink(project.id, project.name)}</li>
            ))}
          </ul>
        </SettingRow>
      )}
      {state.offered && (
        <SettingRow label="Use another project's data" description={SHARED} layout="stacked">
          <div className="flex flex-col gap-2.5 text-[13px]">
            {state.blocked ? (
              <p className="text-muted-foreground">{state.blocked}</p>
            ) : state.candidates.length === 0 ? (
              <p className="text-muted-foreground">
                No other project in your account has data to share yet.
              </p>
            ) : (
              <div className="flex flex-col gap-2 @md:flex-row @md:items-center">
                <label className="sr-only" htmlFor="data-home-choice">
                  Project whose data to use
                </label>
                <select
                  id="data-home-choice"
                  value={choice}
                  onChange={(event) => {
                    setChoice(event.target.value);
                  }}
                  className="h-8 rounded-full border border-foreground/10 bg-neutral-button px-3 text-foreground outline-none focus-visible:border-ring @md:flex-1"
                >
                  <option value="">Choose a project…</option>
                  {state.candidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.name}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  disabled={!chosen || link.isPending}
                  onClick={() => setConfirm(true)}
                >
                  Use this project's data
                </Button>
              </div>
            )}
            {link.isError && (
              <p role="alert" className="text-xs text-destructive">
                {message(link.error)}
              </p>
            )}
          </div>
        </SettingRow>
      )}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={chosen ? `Use the data of ${chosen.name}?` : "Use another project's data?"}
        confirmLabel="Use its data"
        description={
          <>
            <span className="mb-3 block">
              This project will show and change the data of {chosen?.name ?? 'that project'}.
            </span>
            {SHARED} Any records this project has now are kept, hidden until it uses its own data
            again.
          </>
        }
        onConfirm={async () => {
          if (!chosen) return;
          try {
            const result = await link.mutateAsync(chosen.id);
            onLinked(linkedSummary(result, chosen.name));
            setChoice('');
          } catch {
            // Shown under the picker (link.error); the dialog closes so it can be read.
          }
        }}
      />
    </>
  );
}
