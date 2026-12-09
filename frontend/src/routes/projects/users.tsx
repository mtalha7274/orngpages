import { KeyRequired, useServiceReady } from '@/features/install-keys/KeyRequired';
import { DataHomeNote } from '@/features/data-link/DataHomeNote';
import type { AppUser } from '@repo/shared/app';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Mail, Plus } from 'lucide-react';
import { useState } from 'react';
import { FullPageSpinner } from '@/components/common/FullPageSpinner';
import { InlineError } from '@/components/common/InlineError';
import { Button } from '@/components/ui/button';
import { SettingRow, SettingsGroup } from '@/components/common/SettingsLayout';
import { StatusPill } from '@/components/common/StatusPill';
import { AccountSheet } from '@/features/app/AccountSheet';
import type { DataEnv } from '@/features/app/api';
import { formatExactTime, formatRelativeTime } from '@/features/agent/format-time';
import { DataEnvSwitch } from '@/features/app/DataEnvSwitch';
import { Switch } from '@/features/app/ProductSheet';
import { TablePagination, TableToolbar } from '@/features/app/table-controls';
import { downloadTableCsv } from '@/features/app/table-export';
import { useTablePage } from '@/features/app/use-table-page';
import { usageKey } from '@/features/app/usage-api';
import { UsageMeter } from '@/features/app/UsageMeter';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { PANEL_TAB_ROW, panelTabClass } from '@/features/builder/panel-tabs';
import { CapabilityOff } from '@/features/capabilities/CapabilityOff';
import { useProject } from '@/features/projects/use-project';
import { apiRequest } from '@/lib/api/http';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';

interface AuthSettings {
  methods: { id: 'email'; enabled: boolean }[];
  signup: 'open' | 'closed';
  previewSignIn: 'instant' | 'email';
  configured: boolean;
  roles: string[];
  defaultRole: string;
}

const authKey = (projectId: string) => ['projects', projectId, 'app', 'auth'] as const;
const authPath = (projectId: string) => `/projects/${encodeURIComponent(projectId)}/app/auth`;

/** CAPABILITIES-PLAN CB4/CB14: Cloud → Users: who has an account (preview or live), and a Settings tab for how
 * people sign in. Edge to edge with a tab row, like Database and Secrets. */
export function Component() {
  const project = useProject();
  if (!(project.capabilities ?? []).includes('users')) {
    return <CapabilityOff capability="users" />;
  }
  return (
    <>
      <DataHomeNote projectId={project.id} kind="accounts" />
      <UsersView />
    </>
  );
}

function UsersView() {
  const project = useProject();
  const queryClient = useQueryClient();
  const [view, setView] = useState<'accounts' | 'settings'>('accounts');
  const [env, setEnv] = useState<DataEnv>(project.status === 'PUBLISHED' ? 'live' : 'preview');
  const users = useQuery({
    queryKey: ['projects', project.id, 'app', 'users', env],
    queryFn: ({ signal }) =>
      apiRequest<AppUser[]>(`/projects/${encodeURIComponent(project.id)}/app/users?env=${env}`, {
        signal,
      }),
  });
  // OPEN-SOURCE-PLAN OS2.2.3: live sign-in links need email (a self-hosted install's Resend key).
  const emailReady = useServiceReady('email');
  return (
    <div className="@container flex min-w-0 flex-col">
      <h1 className="sr-only">Users</h1>
      <nav aria-label="Users views" className={PANEL_TAB_ROW}>
        {(['accounts', 'settings'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            aria-pressed={view === tab}
            onClick={() => setView(tab)}
            className={panelTabClass(view === tab)}
          >
            {tab === 'accounts' ? 'Accounts' : 'Settings'}
            {tab === 'accounts' && users.data && (
              <span className="text-[11px] font-normal text-muted-foreground tabular-nums">
                {users.data.length}
              </span>
            )}
          </button>
        ))}
        {view === 'accounts' && (
          <span className="flex flex-1 items-center justify-end gap-1 pr-1.5 pl-2">
            <UsageMeter kind="accounts" env={env} />
            <UsageMeter kind="emails" env={env} />
            <DataEnvSwitch env={env} onChange={setEnv} className="ml-0" />
          </span>
        )}
      </nav>
      {!emailReady && (
        <KeyRequired service="email" className="mx-3 mt-3">
          Visitors sign in to your live app with an emailed link, and email isn’t set up yet. The
          preview signs in without one.
        </KeyRequired>
      )}
      {view === 'accounts' ? (
        users.isPending ? (
          <FullPageSpinner />
        ) : users.isError ? (
          <InlineError message="Accounts didn't load." onRetry={() => void users.refetch()} />
        ) : (
          <AccountsTable
            users={users.data}
            env={env}
            refreshing={users.isFetching}
            onRefresh={() => {
              void users.refetch();
              void queryClient.invalidateQueries({ queryKey: usageKey(project.id, env) });
            }}
          />
        )
      ) : (
        <SignInSettings />
      )}
    </div>
  );
}

/** When an account was made: the first 48 bits of its uuidv7 id are its creation time. */
function joinedAt(id: string): string | null {
  const ms = Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : null;
}

/** The accounts as a table, like Cloud → Database: search, refresh, CSV export, numbered rows and pages. */
function AccountsTable({
  users,
  env,
  refreshing,
  onRefresh,
}: {
  users: AppUser[];
  env: DataEnv;
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const project = useProject();
  const settings = useQuery({
    queryKey: authKey(project.id),
    queryFn: ({ signal }) => apiRequest<AuthSettings>(authPath(project.id), { signal }),
  });
  /** The account open in the side sheet: undefined when closed, null for a new one. */
  const [open, setOpen] = useState<AppUser | null | undefined>(undefined);
  const [search, setSearch] = useState('');
  const pagination = useTablePage(`${env}:${search}`);
  const query = search.trim().toLowerCase();
  const filtered = users.filter((user) =>
    `${user.email} ${user.role}`.toLowerCase().includes(query),
  );
  const page = Math.min(
    pagination.page,
    Math.max(0, Math.ceil(filtered.length / pagination.pageSize) - 1),
  );
  const shown = filtered.slice(page * pagination.pageSize, (page + 1) * pagination.pageSize);
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <TableToolbar
        label="Accounts"
        search={search}
        onSearch={setSearch}
        onRefresh={onRefresh}
        refreshing={refreshing}
        onExport={() =>
          downloadTableCsv(`accounts-${env}.csv`, ['Email', 'Role', 'Joined'], async () => ({
            rows: filtered.map((user) => [user.email, user.role, joinedAt(user.id) ?? '']),
            total: filtered.length,
          }))
        }
        action={
          <Button type="button" size="sm" onClick={() => setOpen(null)}>
            <Plus aria-hidden /> Add account
          </Button>
        }
      />
      {shown.length === 0 ? (
        <PanelEmpty
          capability="users"
          title={users.length ? 'No accounts match' : 'No accounts yet'}
          description={
            users.length
              ? undefined
              : env === 'preview'
                ? 'Sign in to your app in the preview to make a test account.'
                : 'People who sign up on your published app show up here.'
          }
        />
      ) : (
        <div className="database-grid">
          <table className="w-full text-left text-[13px]">
            <caption className="sr-only">Accounts</caption>
            <thead>
              <tr>
                <th scope="col" className="w-12 text-center">
                  #
                </th>
                <th scope="col" className="min-w-56">
                  Email
                </th>
                <th scope="col" className="min-w-28">
                  Role
                </th>
                <th scope="col" className="min-w-32">
                  Joined
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((user, index) => {
                const joined = joinedAt(user.id);
                return (
                  <tr
                    key={user.id}
                    className="cursor-pointer hover:bg-mist/50"
                    onClick={() => setOpen(user)}
                  >
                    <th
                      scope="row"
                      className="text-center font-normal text-muted-foreground tabular-nums"
                    >
                      {page * pagination.pageSize + index + 1}
                    </th>
                    <td className="max-w-64 truncate" title={user.email}>
                      <button
                        type="button"
                        className="max-w-full truncate text-left font-medium"
                        onClick={(event) => {
                          event.stopPropagation();
                          setOpen(user);
                        }}
                      >
                        {user.email}
                      </button>
                    </td>
                    <td className="text-muted-foreground capitalize">{user.role}</td>
                    <td
                      className="text-muted-foreground"
                      title={joined ? formatExactTime(joined) : undefined}
                    >
                      {joined ? formatRelativeTime(joined) : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <TablePagination
        page={page}
        pageSize={pagination.pageSize}
        total={filtered.length}
        onPage={pagination.setPage}
        onPageSize={pagination.setPageSize}
      />
      {open !== undefined && (
        <AccountSheet
          key={open?.id ?? 'new'}
          projectId={project.id}
          user={open}
          env={env}
          roles={settings.data?.roles ?? [open?.role ?? 'member']}
          defaultRole={settings.data?.defaultRole ?? 'member'}
          onSaved={onRefresh}
          onOpenChange={(next) => !next && setOpen(undefined)}
        />
      )}
    </div>
  );
}

/** Sign-in settings: the essentials (how people sign in, who can sign up) up front; how the preview signs you in is
 * one level deeper, under More. */
function SignInSettings() {
  const project = useProject();
  const queryClient = useQueryClient();
  const [advanced, setAdvanced] = useState(false);
  const settings = useQuery({
    queryKey: authKey(project.id),
    queryFn: ({ signal }) => apiRequest<AuthSettings>(authPath(project.id), { signal }),
  });
  const update = useMutation({
    mutationFn: (change: Partial<Pick<AuthSettings, 'signup' | 'previewSignIn'>>) =>
      apiRequest<AuthSettings>(authPath(project.id), { method: 'PATCH', body: change }),
    onSuccess: (next) => {
      queryClient.setQueryData(authKey(project.id), next);
      toast('Sign-in settings saved');
    },
    onError: () => toast.error("The setting didn't save. Try again."),
  });

  if (settings.isPending) {
    return <div className="m-5 h-48 animate-pulse rounded-2xl bg-foreground/[0.04] @lg:mx-8" />;
  }
  if (settings.isError) {
    return (
      <InlineError
        message="The sign-in settings didn't load."
        onRetry={() => void settings.refetch()}
      />
    );
  }
  const current = settings.data;

  if (advanced) {
    return (
      <div className="flex animate-page flex-col">
        <div className="px-5 pt-5 @lg:px-8">
          <button
            type="button"
            onClick={() => setAdvanced(false)}
            className="-ml-1 flex w-fit items-center gap-0.5 rounded-md text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <ChevronLeft aria-hidden className="size-4" /> Settings
          </button>
        </div>
        <SettingsGroup id="preview-sign-in" title="Preview">
          <SettingRow
            label="Confirm email in the preview"
            layout="beside"
            description={
              current.previewSignIn === 'email'
                ? 'The preview emails the same sign-in link as your live app, so you can test the real flow.'
                : 'Off: the preview signs you in at once with a test account. Your live app always confirms by email.'
            }
          >
            <Switch
              label="Confirm email in the preview"
              checked={current.previewSignIn === 'email'}
              disabled={update.isPending}
              onChange={(on) => update.mutate({ previewSignIn: on ? 'email' : 'instant' })}
            />
          </SettingRow>
        </SettingsGroup>
      </div>
    );
  }

  return (
    <div className="flex animate-page flex-col">
      <SettingsGroup id="sign-in" title="Sign-in">
        <SettingRow
          label="Email"
          layout="beside"
          description="Members get a sign-in link by email. Opening it confirms the address is theirs, so there are no passwords to forget. More ways to sign in, like Google, will show up here."
        >
          <span className="flex items-center gap-2">
            <Mail aria-hidden className="size-4 text-muted-foreground" />
            <StatusPill tone="success">On</StatusPill>
          </span>
        </SettingRow>
        <SettingRow
          label="Who can sign up"
          layout="responsive"
          description={
            current.signup === 'open'
              ? 'Anyone with an email can create an account.'
              : 'Only people you add can sign in.'
          }
        >
          <fieldset
            aria-label="Who can sign up"
            className="flex rounded-full bg-foreground/[0.05] p-0.5"
          >
            {(['open', 'closed'] as const).map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={current.signup === value}
                disabled={update.isPending}
                onClick={() => current.signup !== value && update.mutate({ signup: value })}
                className={cn(
                  'h-7 rounded-full px-3.5 text-xs font-medium transition-colors',
                  current.signup === value
                    ? 'bg-card text-foreground shadow-soft'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {value === 'open' ? 'Anyone' : 'Only people you add'}
              </button>
            ))}
          </fieldset>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup id="sign-in-more" title="More">
        <button
          type="button"
          onClick={() => setAdvanced(true)}
          className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors outline-none hover:bg-foreground/[0.025] focus-visible:bg-foreground/[0.04]"
        >
          <span className="min-w-0 flex-1 truncate text-[13px] font-medium">Preview sign-in</span>
          <span className="truncate text-[13px] text-muted-foreground">
            {current.previewSignIn === 'email' ? 'By email' : 'Instant'}
          </span>
          <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground/70" />
        </button>
      </SettingsGroup>
    </div>
  );
}
