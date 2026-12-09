import {
  MAX_FORM_ORIGINS,
  normalizeFormOrigin,
  PRODUCT_NAME,
  type FormOriginsDto,
} from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, X } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { CopyButton } from '@/components/common/CopyButton';
import { HelpTip } from '@/components/common/HelpTip';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isApiError } from '@/lib/api/errors';
import { apiRequest } from '@/lib/api/http';
import { queryKeys } from '@/lib/api/query-keys';
import { toast } from '@/lib/toast';

/** CODE-EXPORT-PLAN CE4.2 and CLONE-IMPORT-PLAN LF4.1, LF4.3: where the site's forms send, in Leads → Form settings. */
export const formSettingsKey = (projectId: string) =>
  [...queryKeys.project(projectId), 'form-origins'] as const;
const path = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/form-origins`;

export function formSettingsQuery(projectId: string) {
  return {
    queryKey: formSettingsKey(projectId),
    queryFn: ({ signal }: { signal: AbortSignal }) =>
      apiRequest<FormOriginsDto>(path(projectId), { signal }),
  };
}

function useSetOwnEndpoint(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (url: string | null) =>
      apiRequest<FormOriginsDto>(`${path(projectId)}/own-endpoint`, {
        method: 'PUT',
        body: { url },
      }),
    meta: { suppressErrorToast: true },
    onSuccess: (next) => client.setQueryData(formSettingsKey(projectId), next),
  });
}

function Section({ title, tip, children }: { title: string; tip: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="flex items-center gap-1.5 text-[13px] font-medium">
        {title}
        <HelpTip label={title}>{tip}</HelpTip>
      </h3>
      {children}
    </section>
  );
}

const FIELD = 'h-8 px-2.5 text-[13px] md:text-[13px]';

/** The panel's content: the owner's own address, the form address of a downloaded copy, and its allowed sites. */
export function FormSettings({ projectId }: { projectId: string }) {
  const query = useQuery(formSettingsQuery(projectId));
  if (query.isError) {
    return (
      <InlineError message="These settings didn't load." onRetry={() => void query.refetch()} />
    );
  }
  if (!query.data) {
    return (
      <LoaderCircle
        aria-hidden
        className="mx-auto my-8 size-4 animate-spin text-muted-foreground"
      />
    );
  }
  return (
    <div className="flex flex-col gap-7 pb-6">
      <OwnAddress projectId={projectId} current={query.data.ownEndpoint} />
      {!query.data.ownEndpoint && (
        <Section
          title="Form address"
          tip="Forms on a downloaded copy of your site post here. It's already set in the download."
        >
          <span className="flex min-w-0 items-center gap-1">
            <code className="truncate font-mono text-xs text-muted-foreground">
              {query.data.endpoint}
            </code>
            <CopyButton
              iconOnly
              value={query.data.endpoint}
              label="Copy form address"
              copiedLabel="Form address copied"
            />
          </span>
        </Section>
      )}
      <AllowedSites projectId={projectId} origins={query.data.origins} />
    </div>
  );
}

/** LF4.3: send submissions to the owner's own address (a form service or their server) instead of Leads. */
function OwnAddress({ projectId, current }: { projectId: string; current: string | null }) {
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useSetOwnEndpoint(projectId);
  const submit = (url: string | null) =>
    save.mutate(url, {
      onSuccess: () => {
        setDraft('');
        setProblem(null);
        toast(url ? 'Your forms now send to your address' : 'Your forms send to Leads again');
      },
      onError: (error) =>
        setProblem(isApiError(error) ? error.message : "That didn't save. Please try again."),
    });
  return (
    <Section
      title="Send to my own address"
      tip="For a form service like Formspree, Basin or Zapier, or your own server. Your site's forms post straight there as a normal form, so they don't show up in Leads and we don't send alerts. Your live site switches within a minute."
    >
      {current ? (
        <div className="flex items-center gap-2 rounded-lg border border-separator py-1 pr-1 pl-3">
          <span className="min-w-0 flex-1 truncate text-[13px]">{current}</span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={save.isPending}
            onClick={() => submit(null)}
          >
            Use {PRODUCT_NAME} again
          </Button>
        </div>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (draft.trim()) submit(draft.trim());
          }}
        >
          <Input
            aria-label="Your form address"
            value={draft}
            placeholder="https://formspree.io/f/…"
            autoComplete="off"
            spellCheck={false}
            maxLength={500}
            className={FIELD}
            onChange={(event) => {
              setDraft(event.target.value);
              setProblem(null);
            }}
            disabled={save.isPending}
            aria-invalid={Boolean(problem)}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={!draft.trim() || save.isPending}
          >
            {save.isPending ? <LoaderCircle aria-hidden className="animate-spin" /> : null}
            Save
          </Button>
        </form>
      )}
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </Section>
  );
}

/** CE4.2: the outside sites a downloaded copy's forms may post from. */
function AllowedSites({ projectId, origins }: { projectId: string; origins: string[] }) {
  const client = useQueryClient();
  const [draft, setDraft] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (next: string[]) =>
      apiRequest<FormOriginsDto>(path(projectId), { method: 'PUT', body: { origins: next } }),
    meta: { suppressErrorToast: true },
    onSuccess: (next) => {
      client.setQueryData(formSettingsKey(projectId), next);
      setDraft('');
      setProblem(null);
    },
    onError: (error) =>
      setProblem(isApiError(error) ? error.message : "That didn't save. Please try again."),
  });
  const add = () => {
    const result = normalizeFormOrigin(draft);
    if (!result.ok) {
      setProblem(result.message);
      return;
    }
    if (origins.includes(result.origin)) {
      setProblem('That site is already on the list.');
      return;
    }
    save.mutate([...origins, result.origin]);
  };
  return (
    <Section
      title="Sites where your forms work"
      tip="If you host a downloaded copy of this site somewhere else, only these addresses can send messages through its forms. Use https://, or http://localhost while you try it out."
    >
      {origins.length > 0 && (
        <ul className="flex flex-col divide-y divide-separator rounded-lg border border-separator">
          {origins.map((origin) => (
            <li key={origin} className="flex items-center justify-between gap-2 py-1 pr-1 pl-3">
              <span className="truncate text-[13px]">{origin}</span>
              <Button
                type="button"
                size="icon-xs"
                variant="ghost"
                aria-label={`Remove ${origin}`}
                disabled={save.isPending}
                onClick={() => save.mutate(origins.filter((item) => item !== origin))}
              >
                <X aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {origins.length >= MAX_FORM_ORIGINS ? (
        <p className="text-xs text-muted-foreground">You can add up to {MAX_FORM_ORIGINS} sites.</p>
      ) : (
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            add();
          }}
        >
          <Input
            aria-label="Site address"
            value={draft}
            placeholder="https://www.example.com"
            autoComplete="off"
            spellCheck={false}
            maxLength={300}
            className={FIELD}
            onChange={(event) => {
              setDraft(event.target.value);
              setProblem(null);
            }}
            disabled={save.isPending}
            aria-invalid={Boolean(problem)}
          />
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={!draft.trim() || save.isPending}
          >
            {save.isPending ? <LoaderCircle aria-hidden className="animate-spin" /> : null}
            Add
          </Button>
        </form>
      )}
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </Section>
  );
}

/** LF4.3: above the leads while the forms post elsewhere, with the way back. */
export function OwnAddressNote({ projectId, url }: { projectId: string; url: string }) {
  const save = useSetOwnEndpoint(projectId);
  return (
    <div className="mx-4 mt-3 flex items-center gap-3 rounded-xl bg-foreground/[0.04] px-3.5 py-2.5 text-[13px]">
      <p className="min-w-0 flex-1">
        <span className="font-medium">Submissions go to your address</span>
        <span className="block truncate text-xs text-muted-foreground">{url}</span>
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={save.isPending}
        onClick={() =>
          save.mutate(null, {
            onSuccess: () => toast('Your forms send to Leads again'),
            onError: () => toast.error("That didn't work. Try again."),
          })
        }
      >
        Use {PRODUCT_NAME} again
      </Button>
    </div>
  );
}
