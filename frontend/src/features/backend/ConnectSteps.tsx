import {
  type BackendOptions,
  type BackendReturnTo,
  type ProjectBackendState,
  SUPABASE_PRICING_URL,
} from '@repo/shared/backend';
import type { Project } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { ArrowUpRight, Check, Loader2 } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { AutoHeight } from '@/components/common/AutoHeight';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { backendErrorMessage, backendOptionsQuery, needsReconnect, useChooseBackend } from './api';
import { useConnectSupabase } from './connect';
import { nearestRegion } from './words';
import { SupabaseMark } from './SupabaseMark';

interface StepProps {
  project: Pick<Project, 'id' | 'name'>;
  returnTo: BackendReturnTo;
}

/** The first look: what Supabase adds, what it costs, one button. */
export function ConnectIntro({ project, returnTo }: StepProps) {
  const { connect, busy, finishing, cancelled, error } = useConnectSupabase(project.id, returnTo);
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <p className="text-base font-semibold tracking-tight">Connect your own Supabase</p>
        <p className="text-[15px] text-pretty text-muted-foreground">
          Your app gets its own database, sign-in, file storage and server code, in your own
          Supabase account. The AI you connected sets it all up. It asks you only before it deletes
          data you already have, or opens it to everyone.
        </p>
      </div>
      <Button type="button" className="w-full" onClick={connect} disabled={busy}>
        {busy && <Loader2 aria-hidden className="animate-spin" />}
        {finishing ? 'Connecting Supabase' : 'Connect Supabase'}
      </Button>
      {error ? (
        <Problem error={error} />
      ) : (
        cancelled &&
        !busy && (
          <output className="animate-rise text-[13px] motion-reduce:animate-none">
            Supabase wasn’t approved. Connect again when you’re ready.
          </output>
        )
      )}
      <SupabaseCosts />
    </>
  );
}

/** Who can approve, and what it costs: said where a project's approval starts. */
function SupabaseCosts() {
  return (
    <>
      <p className="text-xs text-pretty text-muted-foreground">
        {/* EB1.1: Auth, Projects and Secrets write need that role; Supabase sends nobody else back. */}
        An owner or administrator of your Supabase organization approves it.
      </p>
      <SupabasePrice />
    </>
  );
}

/** Also where a new Supabase project is made: an account connected right after sign-up hasn't read it yet. */
function SupabasePrice() {
  return (
    <p className="text-xs text-pretty text-muted-foreground">
      Free to start. Supabase pauses a free project after a quiet week, so a live app needs their
      paid plan.{' '}
      <a
        href={SUPABASE_PRICING_URL}
        target="_blank"
        rel="noreferrer"
        className="whitespace-nowrap underline underline-offset-2"
      >
        Their prices
        <ArrowUpRight aria-hidden className="inline size-3" />
      </a>
    </p>
  );
}

/** After the approval: a new Supabase project, or one that's there. */
export function ChooseProject({
  project,
  returnTo,
  connections,
}: StepProps & { connections: ProjectBackendState['connections'] }) {
  const usable = connections.filter((row) => row.status === 'ok');
  const [connectionId, setConnectionId] = useState(() => usable[0]?.id ?? '');
  const connection = usable.find((row) => row.id === connectionId) ?? usable[0];
  const again = useConnectSupabase(project.id, returnTo);
  const options = useQuery({
    ...backendOptionsQuery(project.id, connection?.id ?? ''),
    enabled: connection !== undefined,
  });
  const id = useId();
  if (!connection) return <ConnectIntro project={project} returnTo={returnTo} />;

  return (
    <>
      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold tracking-tight">Where should the data live?</p>
        <p className="text-[13px] text-muted-foreground">
          In your Supabase organization{' '}
          <span className="font-medium text-foreground">{connection.organizationName}</span>.{' '}
          <button
            type="button"
            className="underline underline-offset-2 disabled:opacity-50"
            onClick={again.connect}
            disabled={again.busy}
          >
            Use another one
          </button>
        </p>
      </div>
      {usable.length > 1 && (
        <div className="flex w-full flex-col gap-1.5">
          <Label htmlFor={`${id}-org`} className="text-[13px]">
            Organization
          </Label>
          <Select
            id={`${id}-org`}
            value={connection.id}
            onChange={setConnectionId}
            options={usable.map((row) => ({ value: row.id, label: row.organizationName }))}
          />
        </div>
      )}
      {options.isPending ? (
        <ChooseFormSkeleton />
      ) : options.isError ? (
        <>
          <Problem error={options.error} />
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              if (needsReconnect(options.error)) again.connect();
              else void options.refetch();
            }}
            disabled={again.busy || options.isFetching}
          >
            {needsReconnect(options.error) ? 'Reconnect' : 'Try again'}
          </Button>
        </>
      ) : (
        <ChooseForm key={connection.id} project={project} options={options.data} />
      )}
      {again.error && <Problem error={again.error} />}
    </>
  );
}

/** The form at about its size, while Supabase says which projects and regions there are. */
function ChooseFormSkeleton() {
  return (
    <div className="flex w-full flex-col gap-4">
      <output className="sr-only">Loading</output>
      {['Name', 'Region'].map((label) => (
        <div key={label} className="flex flex-col gap-1.5">
          <span className="text-[13px] font-medium">{label}</span>
          <Skeleton className="h-9 w-full rounded-lg" />
        </div>
      ))}
      <Skeleton className="h-9 w-full rounded-full" />
    </div>
  );
}

function ChooseForm({
  project,
  options,
}: {
  project: Pick<Project, 'id' | 'name'>;
  options: BackendOptions;
}) {
  const id = useId();
  const choose = useChooseBackend(project.id);
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [name, setName] = useState(project.name.slice(0, 60));
  const [region, setRegion] = useState(
    () => nearestRegion(options.regions.map((row) => row.id)) ?? '',
  );
  const [ref, setRef] = useState(options.projects[0]?.ref ?? '');
  const picked = options.projects.find((row) => row.ref === ref);
  const hasProjects = options.projects.length > 0;

  const submit = () =>
    choose.mutate(
      mode === 'new'
        ? { mode, connectionId: options.connectionId, name: name.trim(), region }
        : { mode, connectionId: options.connectionId, ref },
    );

  return (
    <form
      className="flex w-full flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {hasProjects && (
        <div
          role="radiogroup"
          aria-label="Which Supabase project"
          className="grid w-full grid-cols-2 rounded-full bg-foreground/[0.05] p-0.5"
        >
          {(['new', 'existing'] as const).map((value) => (
            <button
              key={value}
              type="button"
              // Drawn as a switch of two pills; a native radio can't hold its label.
              // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
              role="radio"
              aria-checked={mode === value}
              onClick={() => setMode(value)}
              className={cn(
                'h-8 rounded-full text-[13px] font-medium transition-colors duration-200 motion-reduce:transition-none',
                mode === value
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value === 'new' ? 'New project' : 'Use an existing one'}
            </button>
          ))}
        </div>
      )}
      {/* Each choice eases in as it's picked. */}
      <div
        key={mode}
        className="flex flex-col gap-4 motion-safe:animate-in motion-safe:duration-200 motion-safe:fade-in"
      >
        {mode === 'new' ? (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-name`} className="text-[13px]">
                Name
              </Label>
              <Input
                id={`${id}-name`}
                value={name}
                maxLength={60}
                onChange={(event) => setName(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-region`} className="text-[13px]">
                Region
              </Label>
              <Select
                id={`${id}-region`}
                value={region}
                onChange={setRegion}
                options={options.regions.map((row) => ({
                  value: row.id,
                  label: row.label,
                }))}
              />
              <p className="text-xs text-muted-foreground">
                Where most of your visitors are. It can’t be changed later.
              </p>
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-ref`} className="text-[13px]">
              Supabase project
            </Label>
            <Select
              id={`${id}-ref`}
              value={ref}
              onChange={setRef}
              options={options.projects.map((row) => ({
                value: row.ref,
                label: `${row.name} · ${row.regionLabel}${row.paused ? ' · paused' : ''}`,
              }))}
            />
            {picked && picked.usedBy.length > 0 && (
              <p className="text-xs text-warning-soft-foreground">
                {picked.usedBy.join(' and ')} already {picked.usedBy.length === 1 ? 'uses' : 'use'}{' '}
                it. Both projects will share the same data and sign-in.
              </p>
            )}
            {picked?.paused && (
              <p className="text-xs text-muted-foreground">
                It’s paused now. You can wake it once it’s connected.
              </p>
            )}
          </div>
        )}
      </div>
      <Button
        type="submit"
        className="w-full"
        disabled={choose.isPending || (mode === 'new' ? !name.trim() || !region : !ref)}
      >
        {choose.isPending && <Loader2 aria-hidden className="animate-spin" />}
        {mode === 'new' ? 'Create it' : 'Use this one'}
      </Button>
      {choose.error && <Problem error={choose.error} />}
      {mode === 'new' && <SupabasePrice />}
    </form>
  );
}

/** While Supabase sets it up: a minute or two, followed by itself. `linking`: it runs, and what's in it is loading. */
export function Starting({ name, linking = false }: { name: string; linking?: boolean }) {
  return (
    <>
      <p className="text-base font-semibold tracking-tight">Setting up {name}</p>
      <ul className="flex flex-col gap-2.5 text-[13px]">
        <Progress done>Connected to your Supabase account</Progress>
        <Progress done={linking}>Starting the database, sign-in and storage</Progress>
        <Progress later={!linking}>Linking it to your site</Progress>
      </ul>
      <p className="text-xs text-muted-foreground">
        It takes a minute or two. You can leave this page; it carries on.
      </p>
    </>
  );
}

function Progress({
  done,
  later,
  children,
}: {
  done?: boolean;
  later?: boolean;
  children: ReactNode;
}) {
  return (
    <li className={cn('flex items-center gap-2.5', later && 'text-muted-foreground')}>
      <span className="grid size-4 shrink-0 place-items-center">
        {done ? (
          <Check aria-hidden className="size-4 text-success" />
        ) : later ? (
          <span aria-hidden className="size-1.5 rounded-full bg-muted-foreground/50" />
        ) : (
          <Loader2 aria-hidden className="size-4 text-muted-foreground motion-safe:animate-spin" />
        )}
      </span>
      {children}
    </li>
  );
}

/**
 * The card every step sits in (EB6.15). The card and its mark stay where they are from step to step: what's inside
 * fades over, and the height eases to it.
 */
export function ConnectCard({ step, children }: { step: string; children: ReactNode }) {
  return (
    <div className="flex flex-1 items-start justify-center px-6 pt-[clamp(1.5rem,9vh,6rem)] pb-6">
      <div className="w-full max-w-lg animate-rise rounded-2xl border border-foreground/[0.08] bg-card px-6 py-9 shadow-[0_1px_2px_rgb(46_53_64/0.04)] motion-reduce:animate-none sm:px-10 dark:shadow-none">
        <span className="flex size-12 items-center justify-center rounded-2xl border border-foreground/[0.08] bg-foreground/[0.03]">
          <SupabaseMark />
        </span>
        {/* Room at the sides for the focus rings it would cut off. */}
        <AutoHeight className="-mx-1">
          <div
            key={step}
            className="flex flex-col items-start gap-5 px-1 pt-5 pb-1 motion-safe:animate-in motion-safe:duration-300 motion-safe:ease-out motion-safe:fade-in-0"
          >
            {children}
          </div>
        </AutoHeight>
      </div>
    </div>
  );
}

export function Problem({ error }: { error: unknown }) {
  return (
    <p
      role="alert"
      className="animate-rise text-[13px] text-destructive motion-reduce:animate-none"
    >
      {backendErrorMessage(error)}
    </p>
  );
}

function Select({
  id,
  value,
  onChange,
  options,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
}) {
  return (
    <select
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
