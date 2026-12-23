import type {
  AdminFeatureAccount,
  AdminFeatureRow,
  AdminPage,
  AdminSetFeatureEveryoneResponse,
  AdminUserRow,
} from '@repo/shared/admin';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRight, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { ActionDialog, type ActionConfig } from '@/components/action-dialog';
import { Fold } from '@/components/more-options';
import {
  Badge,
  Card,
  cx,
  ErrorBox,
  Input,
  PageHeader,
  Pagination,
  Spinner,
  Switch,
} from '@/components/ui';
import { api } from '@/lib/api';
import { count, dateTime } from '@/lib/format';
import { EDITION } from '@edition';

type List = 'on' | 'off';

/** Accounts shown per page on a list. */
const PAGE_SIZE = 20;

/** "1 account", "3 accounts". */
const accountCount = (n: number) => `${count(n)} account${n === 1 ? '' : 's'}`;

/** "On for everyone, except 2 accounts", "Off, on for 1 account". */
function statusLine(row: AdminFeatureRow): string {
  if (row.everyone) {
    return row.off.length === 0
      ? 'On for everyone.'
      : `On for everyone, except ${accountCount(row.off.length)}.`;
  }
  return row.on.length === 0 ? 'Off for everyone.' : `Off, on for ${accountCount(row.on.length)}.`;
}

/** The list in use now: while it's on for everyone, the accounts it's off for; while it's off, the ones it's on for. */
const activeList = (row: AdminFeatureRow): List => (row.everyone ? 'off' : 'on');

const LIST_TITLE: Record<List, string> = {
  on: 'On for these accounts',
  off: 'Off for these accounts',
};

const LIST_HINT: Record<List, string> = {
  on: 'They have it while it’s off for everyone.',
  off: 'They don’t have it while it’s on for everyone.',
};

/** Waits until typing pauses before searching. */
function useDebounced(value: string, ms = 250): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * Finds an OrngPages account by email or name as you type (the Users list's own search) and adds the one picked;
 * Enter adds what's typed when it's a whole email.
 */
function AccountSearch({
  label,
  exclude,
  busy,
  onPick,
}: {
  label: string;
  exclude: readonly string[];
  busy: boolean;
  onPick: (email: string) => void;
}) {
  const [text, setText] = useState('');
  const [open, setOpen] = useState(false);
  const q = useDebounced(text.trim());
  const found = useQuery({
    queryKey: ['features', 'account-search', q],
    queryFn: () =>
      api<AdminPage<AdminUserRow>>('/users', { query: { q, product: 'pages', pageSize: 8 } }),
    enabled: q.length >= 2,
    staleTime: 30_000,
  });
  const matches = (found.data?.items ?? []).filter((user) => !exclude.includes(user.email));
  const pick = (email: string) => {
    onPick(email);
    setText('');
    setOpen(false);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const first = matches[0];
    if (matches.length === 1 && first) pick(first.email);
    else if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text.trim())) pick(text.trim());
  };

  return (
    <form className="mt-2.5 max-w-sm" onSubmit={submit}>
      <Input
        type="search"
        aria-label={label}
        value={text}
        disabled={busy}
        placeholder="Search accounts by email or name"
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        className="w-full"
      />
      {open && q.length >= 2 && (
        <ul
          aria-label="Matching accounts"
          className="border-line/70 bg-panel mt-1 max-h-72 overflow-auto rounded-xl border py-1"
        >
          {found.isPending ? (
            <li className="px-3 py-2 text-[0.8125rem] text-muted">Searching…</li>
          ) : found.isError ? (
            <li role="alert" className="text-danger px-3 py-2 text-[0.8125rem]">
              {found.error.message}
            </li>
          ) : matches.length === 0 ? (
            <li className="px-3 py-2 text-[0.8125rem] text-muted">No accounts match.</li>
          ) : (
            matches.map((user) => (
              <li key={user.id}>
                <button
                  type="button"
                  className="flex w-full flex-col items-start px-3 py-2 text-left hover:bg-mist"
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => pick(user.email)}
                >
                  <span className="text-sm">{user.email}</span>
                  {user.name && <span className="text-[0.8125rem] text-muted">{user.name}</span>}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </form>
  );
}

function AccountList({ row, list }: { row: AdminFeatureRow; list: List }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (body: { email: string; enabled: boolean }) =>
      api<AdminFeatureRow>(`/features/${row.id}/accounts`, {
        method: 'PUT',
        body: { ...body, list },
      }),
    onSuccess: (next) => {
      queryClient.setQueryData<AdminFeatureRow[]>(['features'], (rows) =>
        rows?.map((item) => (item.id === next.id ? next : item)),
      );
    },
  });
  const accounts: AdminFeatureAccount[] = row[list];
  // 20 at a time; back a page when the last one on it is taken off.
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(accounts.length / PAGE_SIZE));
  const shown = accounts.slice(
    (Math.min(page, pages) - 1) * PAGE_SIZE,
    Math.min(page, pages) * PAGE_SIZE,
  );

  return (
    <div>
      <div className="text-sm font-semibold">{LIST_TITLE[list]}</div>
      <div className="mt-0.5 text-[0.8125rem] text-muted">{LIST_HINT[list]}</div>
      {accounts.length > 0 && (
        <ul className="mt-2.5 flex flex-wrap gap-1.5">
          {shown.map((account) => (
            <li
              key={account.id}
              className="flex items-center gap-1 rounded-full bg-mist py-1 pr-1 pl-3 text-[0.8125rem]"
            >
              <span title={account.name ?? undefined}>{account.email}</span>
              <button
                type="button"
                aria-label={`Take ${account.email} off`}
                className="rounded-full p-1 text-muted hover:bg-pebble/40 hover:text-ink"
                disabled={change.isPending}
                onClick={() => change.mutate({ email: account.email, enabled: false })}
              >
                <X className="size-3.5" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      {accounts.length > PAGE_SIZE && (
        <div className="-mx-5 mt-2.5">
          <Pagination
            page={Math.min(page, pages)}
            pageSize={PAGE_SIZE}
            total={accounts.length}
            onPage={setPage}
          />
        </div>
      )}
      <AccountSearch
        label={`Add an account to "${LIST_TITLE[list]}"`}
        exclude={accounts.map((account) => account.email)}
        busy={change.isPending}
        onPick={(picked) => change.mutate({ email: picked, enabled: true })}
      />
      {change.isError && (
        <p role="alert" className="text-danger mt-2 text-[0.8125rem]">
          {change.error instanceof Error ? change.error.message : 'That didn’t save. Try again.'}
        </p>
      )}
    </div>
  );
}

/**
 * One feature: its switch for everyone up front, how many accounts differ, and the accounts a click away. The list
 * not in use (kept for the next flip) is behind "More options".
 */
function FeatureCard({
  row,
  onSwitch,
}: {
  row: AdminFeatureRow;
  onSwitch: (row: AdminFeatureRow, enabled: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [more, setMore] = useState(false);
  const active = activeList(row);
  const other: List = active === 'on' ? 'off' : 'on';

  return (
    <Card>
      <div className="flex items-start justify-between gap-4 pt-3">
        <div className="min-w-0">
          <h2 className="text-[1.0625rem] font-semibold">{row.name}</h2>
          <p className="mt-0.5 text-[0.8125rem] text-muted">{row.description}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2.5 pt-0.5">
          {EDITION.perAccountFeatures && (
            <span className="text-[0.8125rem] font-medium">Everyone</span>
          )}
          <Switch
            label={EDITION.perAccountFeatures ? `${row.name} for everyone` : row.name}
            checked={row.everyone}
            onChange={(enabled) => onSwitch(row, enabled)}
          />
        </div>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[0.8125rem]">
        {row.everyone ? <Badge tone="ok">On</Badge> : <Badge tone="warn">Off</Badge>}
        <span className="text-muted">
          {EDITION.perAccountFeatures ? statusLine(row) : ''}
          {row.updatedAt ? ` Switched ${dateTime(row.updatedAt)}.` : ''}
        </span>
        {EDITION.perAccountFeatures && (
          <button
            type="button"
            aria-expanded={open}
            className="ml-auto flex items-center gap-1 font-medium text-slate hover:text-ink"
            onClick={() => setOpen((value) => !value)}
          >
            <ChevronRight
              aria-hidden
              className={cx('size-3.5 transition-transform duration-200', open && 'rotate-90')}
            />
            Accounts
          </button>
        )}
      </div>

      {/* Self-hosted (one owner, OPEN-SOURCE-PLAN OS1.3), a feature is only on or off. */}
      {EDITION.perAccountFeatures && (
        <Fold open={open}>
          <div className="border-line/70 mt-4 border-t pt-4">
            <AccountList row={row} list={active} />
            <button
              type="button"
              aria-expanded={more}
              className="mt-4 flex items-center gap-1 text-[0.8125rem] text-muted hover:text-ink"
              onClick={() => setMore((value) => !value)}
            >
              <ChevronRight
                aria-hidden
                className={cx('size-3.5 transition-transform duration-200', more && 'rotate-90')}
              />
              More options
            </button>
            <Fold open={more}>
              <div className="mt-3 rounded-xl bg-mist/60 p-4">
                <AccountList row={row} list={other} />
                <p className="mt-3 text-[0.8125rem] text-muted">
                  Used once the switch for everyone is turned {row.everyone ? 'off' : 'on'}.
                </p>
              </div>
            </Fold>
          </div>
        </Fold>
      )}
    </Card>
  );
}

/** What switching a feature for everyone does, in the confirm dialog. */
function switchConfig(row: AdminFeatureRow, enabled: boolean): ActionConfig {
  const kept = enabled ? row.off.length : row.on.length;
  const chat = row.id === 'builderChat';
  return {
    title: `${enabled ? 'Switch on' : 'Switch off'} ${row.name}${EDITION.perAccountFeatures ? ' for everyone' : ''}`,
    description: [
      chat && !enabled
        ? 'Owners build with their own AI instead: AI chat runs still waiting are cancelled (nothing was charged for them).'
        : null,
      row.id === 'builtInBackend' && !enabled
        ? 'New projects then need Supabase for a database, sign-in or files, so switch Supabase backend on first. Projects already using ours keep it.'
        : null,
      kept > 0
        ? `${count(kept)} account${kept === 1 ? '' : 's'} on its "${enabled ? 'off' : 'on'}" list ${kept === 1 ? 'keeps' : 'keep'} ${enabled ? 'it off' : 'it'}.`
        : null,
    ]
      .filter(Boolean)
      .join(' '),
    confirmLabel: enabled ? 'Switch on' : 'Switch off',
    danger: !enabled,
    submit: (_values, reason) =>
      api<AdminSetFeatureEveryoneResponse>(`/features/${row.id}/everyone`, {
        method: 'PUT',
        body: { enabled, reason },
      }),
  };
}

/**
 * Admin features (you, 2026-12-07): every feature switched for everyone, or for chosen accounts, here and only here.
 * The most important first (the AI chat, connecting AI tools).
 */
export function FeaturesPage() {
  const [action, setAction] = useState<ActionConfig | null>(null);
  const features = useQuery({
    queryKey: ['features'],
    queryFn: () => api<AdminFeatureRow[]>('/features'),
  });

  return (
    <>
      <PageHeader
        title="Features"
        subtitle={
          EDITION.perAccountFeatures
            ? 'Switch each feature for everyone, or for chosen accounts.'
            : 'Switch each feature on or off.'
        }
      />
      {features.isPending ? (
        <Spinner />
      ) : features.isError ? (
        <ErrorBox error={features.error} />
      ) : (
        <div className="flex flex-col gap-4">
          {features.data.map((row) => (
            <FeatureCard
              key={row.id}
              row={row}
              onSwitch={(item, enabled) => setAction(switchConfig(item, enabled))}
            />
          ))}
        </div>
      )}
      <ActionDialog config={action} onClose={() => setAction(null)} />
    </>
  );
}
