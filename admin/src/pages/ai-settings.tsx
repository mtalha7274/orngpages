import {
  AI_EFFORTS,
  AI_SETTING_GROUPS,
  AI_SETTINGS,
  type AdminAiSettingRow,
  type AdminAiSettingsResponse,
  type AiSettingDef,
  type AiSettingGroup,
} from '@repo/shared/admin';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useState } from 'react';
import { useSearchParams } from 'react-router';
import {
  Button,
  Card,
  cx,
  ErrorBox,
  Input,
  PageHeader,
  Select,
  Spinner,
  Switch,
} from '@/components/ui';
import { api, post } from '@/lib/api';

const QUERY_KEY = ['ai-settings'];

/** The page's tabs: the models together (Fast, Capable, the rest), then one tab per kind of setting. */
const TABS: { id: string; label: string; groups: AiSettingGroup[] }[] = [
  { id: 'models', label: 'Models', groups: ['fast', 'capable', 'other'] },
  { id: 'effort', label: 'Reasoning', groups: ['effort'] },
  { id: 'switches', label: 'Switches', groups: ['switches'] },
  { id: 'limits', label: 'Limits', groups: ['limits'] },
  { id: 'app', label: 'AI in apps', groups: ['app'] },
  { id: 'env', label: 'Env only', groups: [] },
];

/**
 * AI-SETTINGS-PLAN AM1: the AI settings, live for every server and audited. Each starts from the env file's value (the
 * default); a value set here overrides it until Reset. API keys and the env-only settings stay in the env files.
 */
export function AiSettingsPage() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((item) => item.id === params.get('tab')) ?? TABS[0]!;
  const query = useQuery({
    queryKey: QUERY_KEY,
    queryFn: () => api<AdminAiSettingsResponse>('/ai-settings'),
  });
  const rows = new Map((query.data?.settings ?? []).map((row) => [row.key, row]));
  const changedIn = (groups: AiSettingGroup[]) =>
    AI_SETTINGS.filter(
      (setting) => groups.includes(setting.group) && rows.get(setting.key)?.overridden,
    ).length;

  return (
    <div>
      <PageHeader
        title="AI settings"
        subtitle="Every setting starts from the server's env file. Change one here and it applies to every server from the next AI call; Reset puts the env value back. Every change is in the audit log."
      />
      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="AI settings">
        {TABS.map((item) => {
          const changed = changedIn(item.groups);
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={tab.id === item.id}
              onClick={() => setParams({ tab: item.id }, { replace: true })}
              className={cx(
                'flex h-8 items-center gap-1.5 rounded-full border px-3 text-[0.8125rem] font-semibold transition-colors',
                tab.id === item.id
                  ? 'border-slate bg-slate text-white'
                  : 'bg-panel border-pebble text-muted hover:text-ink',
              )}
            >
              {item.label}
              {changed > 0 && (
                <span
                  className={cx(
                    'rounded-full px-1.5 text-[0.6875rem] leading-4',
                    tab.id === item.id ? 'bg-white/20' : 'bg-brand-soft text-slate',
                  )}
                  title={`${changed} changed from the default`}
                >
                  {changed}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {query.isLoading && <Spinner />}
      {query.isError && <ErrorBox error={query.error} />}
      {query.data && (
        <div
          key={tab.id}
          role="tabpanel"
          className="flex flex-col gap-5 transition-[opacity,translate] duration-200 motion-reduce:transition-none starting:translate-y-1 starting:opacity-0"
        >
          {tab.id === 'env' ? (
            <Card title="Set in the env files only">
              <p className="mb-4 text-sm text-muted">
                Changed by editing the env file and deploying: a test switch, the OrngBot embedder
                (changing it means embedding every memory again) and per-server plumbing. API keys
                are never shown.
              </p>
              <dl className="grid grid-cols-[minmax(12rem,auto)_1fr] gap-x-5 gap-y-2 text-sm">
                {query.data.envOnly.map((item) => (
                  <div key={item.key} className="contents">
                    <dt className="font-mono text-xs leading-5 text-muted">{item.key}</dt>
                    <dd className="min-w-0 font-mono text-xs leading-5 break-all">
                      {item.value || '—'}
                    </dd>
                  </div>
                ))}
              </dl>
            </Card>
          ) : (
            AI_SETTING_GROUPS.filter((group) => tab.groups.includes(group.id)).map((group) => (
              <Card key={group.id} title={group.title} padded={false}>
                <p className="px-5 pb-1 text-sm text-muted">{group.help}</p>
                <ul className="divide-line/70 divide-y">
                  {AI_SETTINGS.filter((setting) => setting.group === group.id).map((setting) => {
                    const row = rows.get(setting.key);
                    return row ? (
                      // Keyed by its value, so a saved or reset value starts a fresh draft.
                      <SettingRow key={`${setting.key}:${row.value}`} setting={setting} row={row} />
                    ) : null;
                  })}
                </ul>
              </Card>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function SettingRow({ setting, row }: { setting: AiSettingDef; row: AdminAiSettingRow }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(row.value);
  const done = (data: AdminAiSettingsResponse) => queryClient.setQueryData(QUERY_KEY, data);
  const save = useMutation({
    mutationFn: (value: string) =>
      api<AdminAiSettingsResponse>(`/ai-settings/${setting.key}`, {
        method: 'PUT',
        body: { value },
      }),
    onSuccess: done,
  });
  const reset = useMutation({
    mutationFn: () => post<AdminAiSettingsResponse>(`/ai-settings/${setting.key}/reset`),
    onSuccess: done,
  });
  const busy = save.isPending || reset.isPending;
  const dirty = draft.trim() !== row.value;
  const error = save.error ?? reset.error;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (dirty && !busy) save.mutate(draft.trim());
  };

  const control =
    setting.kind === 'switch' ? (
      <Switch
        checked={row.value === 'true'}
        label={setting.label}
        disabled={busy}
        onChange={(next) => save.mutate(next ? 'true' : 'false')}
      />
    ) : setting.kind === 'effort' ? (
      <Select
        className="w-40"
        value={draft}
        disabled={busy}
        aria-label={setting.label}
        onChange={(event) => setDraft(event.target.value)}
        options={AI_EFFORTS.map((effort) => ({ value: effort, label: effort }))}
      />
    ) : (
      <Input
        className={cx(setting.kind === 'model' ? 'w-72 font-mono text-[0.8125rem]' : 'w-40')}
        value={draft}
        disabled={busy}
        inputMode={setting.kind === 'model' ? undefined : 'decimal'}
        placeholder={setting.kind === 'model' ? 'vendor/model' : undefined}
        aria-label={setting.label}
        onChange={(event) => setDraft(event.target.value)}
      />
    );

  return (
    <li className="px-5 py-4">
      <form onSubmit={submit} className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_auto] sm:gap-6">
        <div className="min-w-0">
          <div className="font-semibold" title={setting.key}>
            {setting.label}
          </div>
          <p className="mt-0.5 text-sm text-muted">{setting.help}</p>
        </div>
        <div className="flex flex-col items-start gap-1.5 sm:items-end">
          <div className="flex flex-wrap items-center gap-2 sm:justify-end">
            {control}
            {setting.kind !== 'switch' && dirty && (
              <span className="flex gap-1.5 transition-[opacity,translate] duration-200 motion-reduce:transition-none starting:translate-x-1 starting:opacity-0">
                <Button type="submit" variant="primary" size="sm" disabled={busy}>
                  {save.isPending ? 'Saving…' : 'Save'}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setDraft(row.value)}
                >
                  Cancel
                </Button>
              </span>
            )}
          </div>
          <p className="text-xs text-muted">
            {row.overridden ? (
              <>
                <span className="font-semibold text-slate">Changed</span> · default{' '}
                <span className="font-mono">{shown(setting, row.defaultValue)}</span> ·{' '}
                <button
                  type="button"
                  disabled={busy}
                  className="font-semibold underline-offset-2 hover:text-ink hover:underline disabled:opacity-45"
                  onClick={() => reset.mutate()}
                >
                  {reset.isPending ? 'Resetting…' : 'Reset'}
                </button>
              </>
            ) : (
              'Default'
            )}
          </p>
        </div>
      </form>
      {error && (
        <div className="mt-3 transition-opacity duration-200 motion-reduce:transition-none starting:opacity-0">
          <ErrorBox error={error} />
        </div>
      )}
    </li>
  );
}

/** A switch's default as On/Off; anything else as it is. */
function shown(setting: AiSettingDef, value: string): string {
  if (setting.kind === 'switch') return value === 'true' ? 'On' : 'Off';
  return value || '—';
}
