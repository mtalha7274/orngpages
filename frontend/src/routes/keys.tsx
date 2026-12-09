import {
  INSTALL_SERVICES,
  type InstallKeyDef,
  type InstallKeyState,
  type InstallKeyTestResult,
  type InstallServiceDef,
  type InstallServiceState,
} from '@repo/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { SettingsHeader, SettingsSection } from '@/components/common/SettingsSection';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  installKeysQuery,
  removeInstallKey,
  saveInstallKey,
  testInstallService,
} from '@/features/install-keys/api';
import { platformStatusQuery } from '@/features/platform/api';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

/** Fades and slides into place; still for owners who asked for less motion. */
const APPEAR =
  'transition-[opacity,translate] duration-200 ease-out starting:translate-y-1 starting:opacity-0 motion-reduce:transition-none';

function errorText(error: unknown): string {
  return isApiError(error) ? error.message : 'That didn’t save. Try again.';
}

function StatusBadge({ ready }: { ready: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium transition-colors duration-200 motion-reduce:transition-none',
        ready ? 'bg-success-soft text-success-soft-foreground' : 'bg-muted text-muted-foreground',
      )}
    >
      <span
        aria-hidden
        className={cn('size-1.5 rounded-full', ready ? 'bg-success' : 'bg-muted-foreground/60')}
      />
      {ready ? 'On' : 'Off'}
    </span>
  );
}

/** One key: read-only from the env, saved here (with Replace and Remove), or a field to fill in. */
function KeyRow({
  def,
  state,
  canStore,
}: {
  def: InstallKeyDef;
  state: InstallKeyState;
  canStore: boolean;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState('');
  const onSaved = (data: Awaited<ReturnType<typeof saveInstallKey>>) => {
    queryClient.setQueryData(installKeysQuery().queryKey, data);
  };
  const save = useMutation({
    mutationFn: () => saveInstallKey(def.name, value),
    onSuccess: (data) => {
      onSaved(data);
      setValue('');
      setEditing(false);
      toast(`${def.label} saved`);
    },
  });
  const remove = useMutation({
    mutationFn: () => removeInstallKey(def.name),
    onSuccess: (data) => {
      onSaved(data);
      toast(`${def.label} removed`);
    },
  });
  const id = `key-${def.name}`;
  const shown = state.preview && (def.secret ? `••••${state.preview}` : state.preview);

  if (state.source === 'env') {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">{def.label}</p>
        <p className="truncate font-mono text-sm text-muted-foreground">{shown}</p>
        <p className="text-xs text-muted-foreground">
          Set in the environment ({def.name}), which wins. Change it there.
        </p>
      </div>
    );
  }

  if (state.source === 'app' && !editing) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">{def.label}</p>
          <p className="truncate font-mono text-sm text-muted-foreground">{shown}</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
            Replace
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            Remove
          </Button>
        </div>
      </div>
    );
  }

  const Field = def.multiline ? Textarea : Input;
  return (
    <form
      className={cn('flex flex-col gap-2', APPEAR)}
      onSubmit={(event) => {
        event.preventDefault();
        if (value.trim()) save.mutate();
      }}
    >
      <label htmlFor={id} className="text-sm font-medium">
        {def.label}
      </label>
      <div className={cn('flex gap-2', def.multiline && 'flex-col')}>
        <Field
          id={id}
          value={value}
          onChange={(event: { target: { value: string } }) => setValue(event.target.value)}
          placeholder={def.placeholder}
          autoComplete="off"
          spellCheck={false}
          disabled={!canStore}
          className={cn('font-mono', def.multiline && 'min-h-32 text-xs')}
          {...(def.secret && !def.multiline ? { type: 'password' } : {})}
        />
        <div className="flex gap-2">
          <Button
            type="submit"
            size="sm"
            className={cn(!def.multiline && 'h-9')}
            disabled={!canStore || !value.trim() || save.isPending}
          >
            Save
          </Button>
          {editing && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={cn(!def.multiline && 'h-9')}
              onClick={() => {
                setEditing(false);
                setValue('');
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      </div>
      {save.isError && (
        <p role="alert" className={cn('text-xs text-destructive', APPEAR)}>
          {errorText(save.error)}
        </p>
      )}
    </form>
  );
}

function ServiceSection({
  def,
  state,
  canStore,
}: {
  def: InstallServiceDef;
  state: InstallServiceState;
  canStore: boolean;
}) {
  const [result, setResult] = useState<InstallKeyTestResult | null>(null);
  const test = useMutation({
    mutationFn: () => testInstallService(def.id),
    onMutate: () => setResult(null),
    onSuccess: setResult,
    onError: (error) => setResult({ ok: false, message: errorText(error) }),
  });
  return (
    <SettingsSection
      id={def.id}
      title={def.label}
      description={
        <>
          {def.what}{' '}
          <a
            href={def.getUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
          >
            {def.getLabel}
            <ExternalLink aria-hidden className="size-3" />
          </a>
        </>
      }
    >
      <div className="flex items-center justify-between gap-3">
        <StatusBadge ready={state.ready} />
        {def.testable && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!state.ready || test.isPending}
            onClick={() => test.mutate()}
          >
            {test.isPending ? 'Testing…' : def.id === 'email' ? 'Send a test email' : 'Test'}
          </Button>
        )}
      </div>
      {result && (
        <output
          className={cn(
            'block rounded-lg px-3 py-2 text-sm',
            result.ok
              ? 'bg-success-soft text-success-soft-foreground'
              : 'bg-destructive/10 text-destructive',
            APPEAR,
          )}
        >
          {result.message}
        </output>
      )}
      <div className="flex flex-col gap-5">
        {def.keys.map((key) => {
          const keyState = state.keys.find((candidate) => candidate.name === key.name);
          return keyState ? (
            <KeyRow key={key.name} def={key} state={keyState} canStore={canStore} />
          ) : null;
        })}
      </div>
    </SettingsSection>
  );
}

/**
 * OPEN-SOURCE-PLAN OS0.11, OS2.2.2: a self-hosted owner's keys for the optional services. Saved encrypted on the
 * server; a key set in the environment wins and shows read-only. Each service is off until its keys are all there.
 */
export function Component() {
  // Read before deciding: on a direct visit the status isn't loaded yet, and "not single-owner" would send the owner
  // away (OS2.1).
  const status = useQuery(platformStatusQuery());
  const singleOwner = status.data?.singleOwner ?? false;
  const keys = useQuery({ ...installKeysQuery(), enabled: singleOwner });
  // OS2.2.3: "Set up the key" links here with the service's section (`/keys#ai`).
  const { hash } = useLocation();
  const loaded = Boolean(keys.data);
  useEffect(() => {
    if (!loaded || !hash) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    document
      .getElementById(hash.slice(1))
      ?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  }, [loaded, hash]);
  if (status.isPending) {
    return <FullPageSpinner />;
  }
  if (!singleOwner) {
    return <Navigate to="/account" replace />;
  }
  return (
    <div className="mx-auto w-full max-w-4xl">
      <SettingsHeader
        title="Keys"
        description="Your own accounts for AI, email, photos, Google sign-in and GitHub. Each one switches on once its keys are here."
      />
      {keys.data && !keys.data.canStore && (
        <output
          className={cn(
            'mb-6 block rounded-xl bg-warning-soft px-4 py-3 text-sm text-warning-soft-foreground',
            APPEAR,
          )}
        >
          Keys can’t be saved here until the install has a master key: set SITE_SECRETS_KEYS in its
          environment (the setup guide shows how). Until then, put keys in the environment.
        </output>
      )}
      {keys.isError && (
        <p role="alert" className="text-sm text-destructive">
          {errorText(keys.error)}
        </p>
      )}
      {keys.data &&
        INSTALL_SERVICES.map((service) => {
          const state = keys.data.services.find((candidate) => candidate.id === service.id);
          return state ? (
            <ServiceSection
              key={service.id}
              def={service}
              state={state}
              canStore={keys.data.canStore}
            />
          ) : null;
        })}
    </div>
  );
}
