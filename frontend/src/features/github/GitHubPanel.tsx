import {
  GITHUB_ERROR,
  type GitHubInstallationDto,
  type GitHubLinkDto,
  type GitHubProjectDto,
  type GitHubRepoDto,
  type GitHubReturnTo,
  PRODUCT_NAME,
  type Project,
} from '@repo/shared';
import { useIsFetching, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  GitBranch,
  Globe,
  Loader2,
  Lock,
  Plus,
  Search,
} from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { formatRelativeTime } from '@/features/agent/format-time';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import {
  connectGitHub,
  disconnectGitHub,
  forgetGitHubAuthorization,
  githubKeys,
  githubReposQuery,
  linkGitHubRepo,
  pushAnyway,
  syncWithGitHub,
} from './api';
import { type ConnectMode, errorCode, errorMessage, GitHubError, isNameError } from './GitHubError';
import { GitHubMark } from './GitHubMark';
import { LastPull } from './LastPull';
import { PullHold } from './PullHold';
import { SecretHold } from './SecretHold';

/** GC10: both ways, and never a surprise on the live site. */
const twoWayNote = (branch: string) =>
  `Commits pushed to ${branch} come back into your draft in ${PRODUCT_NAME}. Your site changes when you publish.`;
/** CE5.11: the app never needs more than the one repository, and a repo it creates is added by GitHub itself. */
const REPOSITORY_ACCESS_NOTE =
  'When GitHub asks which repositories to allow, choose “Only select repositories” and pick one. The app can’t open the others, and a new repository we make for you is added by itself.';
/** The server lists at most this many repos, the most recently pushed first. */
const MAX_LISTED_REPOS = 300;
/** GC4.3: a search box above this many. */
const SEARCH_FROM = 10;
/** Where GitHub lists the user's installations, when the linked repo's installation isn't known. */
const INSTALLATIONS_URL = 'https://github.com/settings/installations';
/** GC9.1: secondary actions are quiet text links. */
const QUIET =
  'text-xs text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline disabled:pointer-events-none disabled:opacity-50';

interface CardProps {
  project: Project;
  state: GitHubProjectDto;
  /** GC2.3: where the card is, so the way back from GitHub lands here. */
  returnTo: GitHubReturnTo;
}

function useSetState(projectId: string) {
  const queryClient = useQueryClient();
  return (state: GitHubProjectDto) => queryClient.setQueryData(githubKeys.state(projectId), state);
}

/** GC2.4: the state fetch is when the server checks with GitHub (GC1.1); connect buttons wait for it. */
function useReconciling(projectId: string): boolean {
  return useIsFetching({ queryKey: githubKeys.state(projectId), exact: true }) > 0;
}

/** CE5.2: off to GitHub to install the app and authorise (or only authorise). Stays busy until the page leaves, so
 * the button doesn't flash back while GitHub loads (GC2.4), and comes back when the browser returns to this page. */
function useConnect(projectId: string, returnTo: GitHubReturnTo) {
  const [leaving, setLeaving] = useState(false);
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: (mode: ConnectMode) => connectGitHub({ projectId, mode, returnTo }),
    meta: { suppressErrorToast: true },
    onSuccess: async ({ url }) => {
      // Already connected: the installations were read in place, so the card just moves on.
      if (!url) {
        await queryClient.invalidateQueries({ queryKey: githubKeys.state(projectId) });
        return;
      }
      setLeaving(true);
      window.location.assign(url);
    },
  });

  // GC2.3: Back from GitHub restores this page from the browser's cache; the card offers the same action again.
  useEffect(() => {
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false);
    };
    window.addEventListener('pageshow', onShow);
    return () => window.removeEventListener('pageshow', onShow);
  }, []);

  return {
    mutate: mutation.mutate,
    retry: () => mutation.mutate(mutation.variables ?? 'auto'),
    isPending: mutation.isPending || leaving,
    error: mutation.error,
  };
}

type Connect = ReturnType<typeof useConnect>;

/** CE5.9, GITHUB-CONNECT-PLAN GC2: the GitHub card, the same in the Code view and Settings (GC2.5). */
export function GitHubPanel({ project, state, returnTo }: CardProps) {
  // GC6.5: a link paused by a lapsed plan stays in view, under "Comes with Starter".
  if (state.link) return <LinkedRepo project={project} state={state} returnTo={returnTo} />;
  if (!state.allowed) {
    return (
      <div className="pb-4">
        <PlanLine />
      </div>
    );
  }
  if (!state.connected) return <ConnectStep project={project} returnTo={returnTo} />;
  if (state.installations.length === 0) {
    return state.pendingApprovals.length > 0 ? (
      <PendingApproval project={project} state={state} returnTo={returnTo} />
    ) : (
      <InstallStep project={project} state={state} returnTo={returnTo} />
    );
  }
  return <PickRepo project={project} state={state} returnTo={returnTo} />;
}

// ---------------------------------------------------------------------------------------------------------------
// Layout pieces
// ---------------------------------------------------------------------------------------------------------------

function MarkTile({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-10 shrink-0 items-center justify-center rounded-xl bg-foreground text-background',
        className,
      )}
    >
      <GitHubMark className="size-5" />
    </span>
  );
}

/** The first-run screens: a mark, one line of why, one action. */
function Intro({ title, text, children }: { title: string; text: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-5 pt-1 pb-4 text-center">
      <MarkTile />
      <div className="space-y-1.5">
        <p className="text-[0.9375rem] font-medium text-foreground">{title}</p>
        <p className="mx-auto max-w-[19rem] text-[0.8125rem] leading-relaxed text-muted-foreground">
          {text}
        </p>
      </div>
      {/* The action is a small button in the middle, its notes under it. */}
      <div className="flex w-full flex-col items-center gap-3">{children}</div>
    </div>
  );
}

/** The bottom row: quiet things on the left, the one primary action on the right. */
function Footer({ start, end }: { start?: ReactNode; end?: ReactNode }) {
  return (
    <div className="flex min-h-9 items-center justify-between gap-3 border-t border-foreground/10 pt-4">
      <div className="min-w-0">{start}</div>
      <div className="flex shrink-0 items-center gap-3">{end}</div>
    </div>
  );
}

function PlanLine() {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/60 px-4 py-3 text-sm">
      <span className="text-muted-foreground">Comes with Starter</span>
      <Button size="sm" asChild>
        <Link to="/billing#plans">Choose a plan</Link>
      </Button>
    </div>
  );
}

function ConnectError({ connect }: { connect: Connect }) {
  if (!connect.error) return null;
  return (
    <GitHubError
      error={connect.error}
      handlers={{ connect: connect.mutate, retry: connect.retry, busy: connect.isPending }}
    />
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Before a repo is linked
// ---------------------------------------------------------------------------------------------------------------

/** Not connected: one action, Connect GitHub. */
function ConnectStep({ project, returnTo }: { project: Project; returnTo: GitHubReturnTo }) {
  const connect = useConnect(project.id, returnTo);
  const reconciling = useReconciling(project.id);
  return (
    <Intro
      title="Sync your code to GitHub"
      text={`Every change you save is pushed to a private repository you own, and commits you push there come back here. ${REPOSITORY_ACCESS_NOTE}`}
    >
      <Button
        size="sm"
        onClick={() => connect.mutate('auto')}
        disabled={connect.isPending || reconciling}
      >
        {connect.isPending ? <Loader2 className="animate-spin" /> : <GitHubMark />}
        Connect GitHub
      </Button>
      <ConnectError connect={connect} />
    </Intro>
  );
}

/** GC2.1: signed in to GitHub, but the app isn't installed anywhere (or was uninstalled everywhere). */
function InstallStep({ project, state, returnTo }: CardProps) {
  const connect = useConnect(project.id, returnTo);
  const reconciling = useReconciling(project.id);
  return (
    <div className="space-y-4 pb-4">
      <Intro
        title="Install the app on your GitHub account"
        text={`It's how we push to your repository. ${REPOSITORY_ACCESS_NOTE}`}
      >
        <Button
          size="sm"
          onClick={() => connect.mutate('install')}
          disabled={connect.isPending || reconciling}
        >
          {connect.isPending ? <Loader2 className="animate-spin" /> : <GitHubMark />}
          Install on GitHub
        </Button>
        <ConnectError connect={connect} />
      </Intro>
      <Footer
        start={<SignedInAs state={state} />}
        end={
          <button
            type="button"
            className={QUIET}
            onClick={() => connect.mutate('auto')}
            disabled={connect.isPending || reconciling}
          >
            Already installed? Check again
          </button>
        }
      />
    </div>
  );
}

function ownersPhrase(state: GitHubProjectDto): string {
  // GitHub doesn't always say which organisation was asked; the server then sends ''.
  const logins = state.pendingApprovals.map((item) => item.accountLogin || 'your organisation');
  if (logins.length === 1) return `${logins[0]}'s owner`;
  return `the owners of ${logins.slice(0, -1).join(', ')} and ${logins.at(-1)}`;
}

/** GC2.2: an organisation member asked to install; an owner has to approve it on GitHub. */
function PendingApproval({ project, state, returnTo }: CardProps) {
  const connect = useConnect(project.id, returnTo);
  const reconciling = useReconciling(project.id);
  const queryClient = useQueryClient();
  return (
    <div className="space-y-4 pb-4">
      <Intro
        title={`Waiting for ${ownersPhrase(state)} to approve`}
        text="An owner has to approve the app on GitHub. Once they do, the account shows up here."
      >
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void queryClient.refetchQueries({ queryKey: githubKeys.state(project.id), exact: true })
          }
          disabled={reconciling}
        >
          {reconciling && <Loader2 className="animate-spin" />}
          Check again
        </Button>
        <ConnectError connect={connect} />
      </Intro>
      <Footer
        start={<SignedInAs state={state} />}
        end={
          <button
            type="button"
            className={QUIET}
            onClick={() => connect.mutate('install')}
            disabled={connect.isPending || reconciling}
          >
            Install on another account
          </button>
        }
      />
    </div>
  );
}

/** GC6.2: whoever is signed in to GitHub in the browser gets connected; this lets the owner switch. */
function useForgetGitHub(login: string | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: forgetGitHubAuthorization,
    meta: { suppressErrorToast: true },
    onSuccess: async () => {
      toast(
        `Signed out of ${login ?? 'GitHub'}. Sign in to the other account on GitHub, then Connect.`,
      );
      // The sign-in is the user's, so every project's card changes.
      await queryClient.invalidateQueries({
        predicate: (query) => query.queryKey[0] === 'projects' && query.queryKey[2] === 'github',
      });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}

function SignedInAs({ state }: { state: GitHubProjectDto }) {
  const forget = useForgetGitHub(state.githubLogin);
  if (!state.connected || !state.githubLogin) return null;
  return (
    <p className="truncate text-xs text-muted-foreground">
      Signed in as <span className="text-foreground/80">{state.githubLogin}</span>
      <span aria-hidden> · </span>
      <button
        type="button"
        className={QUIET}
        onClick={() => forget.mutate()}
        disabled={forget.isPending}
      >
        {forget.isPending ? 'Signing out' : 'Use another GitHub account'}
      </button>
    </p>
  );
}

function Initial({ login }: { login: string }) {
  return (
    <span
      aria-hidden
      className="flex size-5 shrink-0 items-center justify-center rounded-full bg-muted text-[0.625rem] font-medium text-foreground/80 uppercase"
    >
      {login.charAt(0)}
    </span>
  );
}

/** The account the repo goes to, as a small switcher; adding an account and switching sign-in live in its menu. */
function AccountMenu({
  state,
  installation,
  onPick,
  connect,
}: {
  state: GitHubProjectDto;
  installation: GitHubInstallationDto;
  onPick: (id: number) => void;
  connect: Connect;
}) {
  const forget = useForgetGitHub(state.githubLogin);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="-mr-2 gap-1.5 px-2 text-[0.8125rem]"
          disabled={connect.isPending || forget.isPending}
          aria-label={`Account: ${installation.accountLogin}`}
        >
          <Initial login={installation.accountLogin} />
          {installation.accountLogin}
          <ChevronDown className="size-3.5 text-muted-foreground" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Push to
        </DropdownMenuLabel>
        {state.installations.map((item) => (
          <DropdownMenuItem key={item.id} onSelect={() => onPick(item.id)}>
            <Initial login={item.accountLogin} />
            <span className="flex-1 truncate">{item.accountLogin}</span>
            {item.id === installation.id && <Check className="size-3.5" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => connect.mutate('install')}>
          <Plus className="size-4 text-muted-foreground" />
          Add an account
        </DropdownMenuItem>
        {state.githubLogin && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => forget.mutate()}>
              <span className="truncate text-muted-foreground">
                Signed in as {state.githubLogin}.{' '}
                <span className="text-foreground">Use another account</span>
              </span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function repoName(slug: string): string {
  return slug.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 100) || 'site';
}

function shortName(repo: GitHubRepoDto): string {
  return repo.fullName.split('/').slice(1).join('/') || repo.fullName;
}

function repoNote(repo: GitHubRepoDto): { text: string; disabled: boolean } {
  if (repo.archived) return { text: 'Archived', disabled: true };
  if (!repo.canPush) return { text: "Can't push", disabled: true };
  // GC0.3: a repo with files can be picked; this site's own earlier push links as is, others are replaced on request.
  if (!repo.empty) return { text: 'Has files', disabled: false };
  // GC4.1: GitHub's size lags, so "empty" is only a hint; linking checks for real.
  return { text: 'Empty', disabled: false };
}

/** An empty repo first; else any the site can go to. */
function firstUsable(repos: GitHubRepoDto[] | undefined): GitHubRepoDto | undefined {
  return (
    repos?.find((repo) => repo.empty && !repoNote(repo).disabled) ??
    repos?.find((repo) => !repoNote(repo).disabled)
  );
}

type Choice = 'new' | number;

/**
 * One list, one choice, one primary action: the repos the app can reach and "New private repository". When the
 * owner chose repos on GitHub ("Only select repositories"), those come first and the first usable one is picked.
 */
function PickRepo({ project, state, returnTo }: CardProps) {
  const [installationId, setInstallationId] = useState(state.installations[0]!.id);
  // GC1.1 may drop the picked account while the card is open.
  const installation =
    state.installations.find((item) => item.id === installationId) ?? state.installations[0]!;
  const selectedOnly = installation.repositorySelection === 'selected';
  const connect = useConnect(project.id, returnTo);
  const repos = useQuery(githubReposQuery(project.id, installation.id));
  const [picked, setPicked] = useState<Choice | null>(null);
  const [name, setName] = useState(repoName(project.slug));
  const [search, setSearch] = useState('');
  const [showBlocked, setShowBlocked] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const setState = useSetState(project.id);

  // Until the owner picks, the default follows what they chose on GitHub.
  const choice: Choice = picked ?? (selectedOnly ? (firstUsable(repos.data)?.id ?? 'new') : 'new');
  const chosenRepo = typeof choice === 'number' ? repos.data?.find((r) => r.id === choice) : null;

  const create = useMutation({
    mutationFn: () =>
      linkGitHubRepo(project.id, {
        installationId: installation.id,
        create: { name, private: true },
      }),
    meta: { suppressErrorToast: true },
    onSuccess: (next) => {
      setState(next);
      toast.success('Repository created. The first push is on its way.');
    },
    onError: (error) => {
      // GC3.1: the fix for a name GitHub refused is the name itself.
      if (isNameError(error)) {
        nameRef.current?.focus();
        nameRef.current?.select();
      }
    },
  });
  const link = useMutation({
    mutationFn: ({ repo, replace }: { repo: GitHubRepoDto; replace: boolean }) =>
      linkGitHubRepo(project.id, {
        installationId: installation.id,
        repoId: repo.id,
        ...(replace ? { replace: true } : {}),
      }),
    meta: { suppressErrorToast: true },
    onSuccess: (next, { replace }) => {
      setState(next);
      toast.success(
        replace
          ? 'Linked. The first push replaces its files.'
          : 'Linked. The first push is on its way.',
      );
    },
  });

  const choose = (next: Choice) => {
    setPicked(next);
    create.reset();
    link.reset();
  };
  const switchAccount = (id: number) => {
    setInstallationId(id);
    setPicked(null);
    setSearch('');
    setShowBlocked(false);
    create.reset();
    link.reset();
  };

  const busy = create.isPending || link.isPending;
  // GC0.3: the chosen repo has someone else's files; the owner confirms replacing them (history stays on GitHub).
  const confirmReplace =
    choice !== 'new' &&
    link.isError &&
    errorCode(link.error) === GITHUB_ERROR.REPO_NOT_EMPTY &&
    link.variables?.repo.id === choice;
  const validName = /^[A-Za-z0-9._-]{1,100}$/.test(name);
  const canSubmit =
    !busy && (choice === 'new' ? validName : Boolean(chosenRepo && !repoNote(chosenRepo).disabled));
  const submit = () => {
    if (!canSubmit) return;
    if (choice === 'new') create.mutate();
    else if (chosenRepo) link.mutate({ repo: chosenRepo, replace: confirmReplace });
  };

  const query = search.trim().toLowerCase();
  const matching = (repos.data ?? []).filter(
    (repo) => !query || repo.fullName.toLowerCase().includes(query),
  );
  // Repos that can't take the site (files, archived, no push) stay out of the way unless asked for.
  const usable = matching.filter((repo) => !repoNote(repo).disabled);
  const blocked = matching.filter((repo) => repoNote(repo).disabled);
  const blockedLine =
    blocked.length === 1
      ? "1 repository can't be used (archived, or you can't push to it)."
      : `${blocked.length} repositories can't be used (archived, or you can't push to them).`;
  const shown = showBlocked ? [...usable, ...blocked] : usable;

  const newRow = (
    <NewRepoRow
      key="new"
      checked={choice === 'new'}
      onCheck={() => choose('new')}
      login={installation.accountLogin}
      name={name}
      onName={(value) => {
        setName(value);
        if (create.isError) create.reset();
      }}
      invalid={create.isError && isNameError(create.error)}
      inputRef={nameRef}
      onSubmit={submit}
    />
  );
  const repoRows = shown.map((repo) => (
    <RepoRow
      key={repo.id}
      repo={repo}
      checked={choice === repo.id}
      onCheck={() => choose(repo.id)}
      busy={link.isPending && link.variables?.repo.id === repo.id}
    />
  ));
  const error = create.error ?? (confirmReplace ? null : link.error);
  const listedCount = repos.data?.length ?? 0;

  return (
    <div className="space-y-5 pb-4 text-sm">
      <div className="flex items-center justify-between gap-3">
        <p className="text-muted-foreground">Choose where your code goes</p>
        <AccountMenu
          state={state}
          installation={installation}
          onPick={switchAccount}
          connect={connect}
        />
      </div>

      {state.pendingApprovals.length > 0 && (
        <p className="-mt-3 text-xs text-muted-foreground">
          Waiting for {ownersPhrase(state)} to approve.
        </p>
      )}
      <ConnectError connect={connect} />

      <div className="space-y-2.5">
        <div className="overflow-hidden rounded-xl border border-foreground/12 bg-foreground/[0.02]">
          {listedCount > SEARCH_FROM && (
            <div className="relative border-b border-foreground/10">
              <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search repositories"
                aria-label="Search repositories"
                className="h-11 w-full bg-transparent pr-4 pl-11 text-sm outline-none placeholder:text-muted-foreground"
              />
            </div>
          )}
          <div role="radiogroup" aria-label="Repository" className="max-h-80 overflow-y-auto">
            {/* Chosen on GitHub: theirs first. Otherwise a new one is the usual pick. */}
            {!selectedOnly && !query && newRow}
            {repos.isPending ? (
              <p className="flex items-center gap-2.5 px-4 py-3.5 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Loading repositories
              </p>
            ) : repos.isError ? (
              <div className="p-3">
                <GitHubError
                  error={repos.error}
                  handlers={{
                    connect: connect.mutate,
                    retry: () => void repos.refetch(),
                    busy: repos.isFetching || connect.isPending,
                  }}
                />
              </div>
            ) : query && matching.length === 0 ? (
              <p className="px-4 py-3.5 text-muted-foreground">
                No repository matches "{search.trim()}".
              </p>
            ) : (
              repoRows
            )}
            {(selectedOnly || query) && newRow}
          </div>
        </div>

        {(blocked.length > 0 || selectedOnly || listedCount >= MAX_LISTED_REPOS) && (
          <div className="space-y-1 px-1 text-xs leading-relaxed text-muted-foreground">
            {blocked.length > 0 && (
              <p>
                {blockedLine}{' '}
                <button
                  type="button"
                  className="text-foreground/80 underline-offset-4 hover:text-foreground hover:underline"
                  onClick={() => setShowBlocked((value) => !value)}
                >
                  {showBlocked ? 'Hide' : 'Show'}
                </button>
              </p>
            )}
            {listedCount >= MAX_LISTED_REPOS && <p>Showing the {MAX_LISTED_REPOS} most recent.</p>}
            {/* GC4.4: with "Only select repositories", a repo the app can't see is added on GitHub. */}
            {selectedOnly && (
              <a
                href={installation.settingsUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-0.5 text-foreground/80 underline-offset-4 hover:text-foreground hover:underline"
              >
                Don't see it? Add it to the app on GitHub
                <ArrowUpRight className="size-3" />
              </a>
            )}
          </div>
        )}
      </div>

      {/* CE5.9: a public repo shows every change, even before it's published. */}
      {chosenRepo && !chosenRepo.private && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 px-3.5 py-2.5 text-[0.8125rem] text-amber-800 dark:text-amber-300">
          <Globe className="mt-0.5 size-3.5 shrink-0" />
          {chosenRepo.fullName} is public: every change will show there, even before you publish.
        </p>
      )}

      {confirmReplace && (
        <div
          role="alert"
          className="space-y-2 rounded-lg bg-foreground/[0.05] px-4 py-3.5 text-[0.8125rem] leading-relaxed"
        >
          <p className="text-foreground/90">{errorMessage(link.error)}</p>
          <p className="text-xs text-muted-foreground">
            One new commit replaces them with your site. Anything in .github stays.{' '}
            <button
              type="button"
              className="text-foreground/80 underline-offset-4 hover:text-foreground hover:underline"
              onClick={() => choose('new')}
            >
              Create a new one instead
            </button>
          </p>
        </div>
      )}

      {error && (
        <GitHubError
          error={error}
          handlers={{
            connect: connect.mutate,
            retry: submit,
            useExisting: () => {
              const repo = firstUsable(repos.data);
              if (repo) choose(repo.id);
            },
            createNew: () => choose('new'),
            repo: choice === 'new' ? `${installation.accountLogin}/${name}` : chosenRepo?.fullName,
            busy: busy || connect.isPending,
          }}
        />
      )}

      {/* A small button at the row's end, like Transfer and Take offline below it. */}
      <div className="flex justify-end">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={submit}
          disabled={!canSubmit || repos.isPending}
        >
          {busy && <Loader2 className="animate-spin" />}
          {choice === 'new'
            ? 'Create and push'
            : confirmReplace
              ? 'Replace files and push'
              : 'Push to this repository'}
        </Button>
      </div>
    </div>
  );
}

function Radio({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-[1.125rem] shrink-0 items-center justify-center rounded-full border-[1.5px] transition-colors',
        checked ? 'border-foreground bg-foreground' : 'border-foreground/30',
      )}
    >
      {checked && <span className="size-1.5 rounded-full bg-background" />}
    </span>
  );
}

const ROW =
  'flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors has-[input:focus-visible]:bg-foreground/[0.06]';
const DIVIDER = 'not-last:border-b not-last:border-foreground/10';
const SELECTED = 'bg-foreground/[0.06]';
const HOVER = 'hover:bg-foreground/[0.03]';
const RADIO_NAME = 'github-repo';

function RepoRow({
  repo,
  checked,
  onCheck,
  busy,
}: {
  repo: GitHubRepoDto;
  checked: boolean;
  onCheck: () => void;
  busy: boolean;
}) {
  const note = repoNote(repo);
  return (
    <label
      className={cn(
        ROW,
        DIVIDER,
        checked && SELECTED,
        note.disabled ? 'cursor-not-allowed' : 'cursor-pointer',
        !checked && !note.disabled && HOVER,
      )}
    >
      <input
        type="radio"
        name={RADIO_NAME}
        className="sr-only"
        checked={checked}
        disabled={note.disabled}
        onChange={onCheck}
      />
      <Radio checked={checked} />
      <span
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2.5',
          note.disabled ? 'text-muted-foreground' : 'text-foreground',
        )}
      >
        {busy ? (
          <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
        ) : repo.private ? (
          <Lock className="size-3.5 shrink-0 text-muted-foreground" />
        ) : (
          <Globe className="size-3.5 shrink-0 text-muted-foreground" />
        )}
        <span className="truncate">{shortName(repo)}</span>
      </span>
      <span
        className="shrink-0 text-xs text-muted-foreground"
        title={note.disabled ? undefined : 'Checked again when you push'}
      >
        {note.text}
      </span>
    </label>
  );
}

function NewRepoRow({
  checked,
  onCheck,
  login,
  name,
  onName,
  invalid,
  inputRef,
  onSubmit,
}: {
  checked: boolean;
  onCheck: () => void;
  login: string;
  name: string;
  onName: (value: string) => void;
  invalid: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onSubmit: () => void;
}) {
  return (
    <div className={cn(DIVIDER, checked && SELECTED)}>
      <label className={cn(ROW, 'cursor-pointer', !checked && HOVER)}>
        <input
          type="radio"
          name={RADIO_NAME}
          className="sr-only"
          checked={checked}
          onChange={onCheck}
        />
        <Radio checked={checked} />
        <span className="flex min-w-0 flex-1 items-center gap-2.5 text-foreground">
          <Plus className="size-3.5 shrink-0 text-muted-foreground" />
          New private repository
        </span>
      </label>
      {checked && (
        <form
          className="space-y-2 px-4 pb-4 pl-[2.9rem]"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 text-muted-foreground">{login} /</span>
            <Input
              ref={inputRef}
              value={name}
              onChange={(event) => onName(event.target.value)}
              aria-label="Repository name"
              aria-invalid={invalid || undefined}
              className="h-9 bg-background"
            />
          </div>
          <p className="text-xs text-muted-foreground">If the name is taken, we add -2.</p>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------
// Linked
// ---------------------------------------------------------------------------------------------------------------

function statusLine(link: GitHubLinkDto): string {
  if (link.status === 'active') {
    if (link.pending) return 'Syncing';
    return link.lastPushedAt
      ? `Pushed ${formatRelativeTime(link.lastPushedAt).toLowerCase()}`
      : 'Ready';
  }
  if (link.status === 'paused') return 'Paused';
  if (link.status === 'disconnected') return 'Not connected';
  if (link.hold) return 'Waiting for you';
  return 'Sync failed';
}

/** GC5: the one fix for a link's problem, by its code. */
type Fix = 'install' | 'unsuspend' | 'reconnect' | 'add' | 'pick' | 'retry';

function fixFor(link: GitHubLinkDto): Fix {
  switch (link.errorCode) {
    case 'app_removed':
      return 'install';
    case 'suspended':
      return 'unsuspend';
    case 'access_lost':
    case 'permission':
      return 'reconnect';
    case 'repo_removed':
      return 'add';
    case 'repo_deleted':
      return 'pick';
    default:
      // `secret_blocked`, `branch_protected`, `repo_archived`, `too_large`, GitHub busy.
      return link.status === 'disconnected' && !link.errorCode ? 'pick' : 'retry';
  }
}

/** The link's installation settings: from the link, else found by the repo's owner. */
function linkSettingsUrl(state: GitHubProjectDto, link: GitHubLinkDto): string {
  if (link.settingsUrl) return link.settingsUrl;
  const owner = link.repoFullName.split('/')[0]?.toLowerCase();
  const installation = state.installations.find(
    (item) => item.accountLogin.toLowerCase() === owner,
  );
  return installation?.settingsUrl ?? INSTALLATIONS_URL;
}

function LinkedRepo({ project, state, returnTo }: CardProps) {
  const link = state.link!;
  const setState = useSetState(project.id);
  const connect = useConnect(project.id, returnTo);
  const reconciling = useReconciling(project.id);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const push = useMutation({
    mutationFn: () => syncWithGitHub(project.id),
    meta: { suppressErrorToast: true },
    onSuccess: setState,
  });
  // CE1.19: a yes to exactly the files shown; if the code moved on meanwhile, the card shows what's held now.
  const queryClient = useQueryClient();
  const anyway = useMutation({
    mutationFn: (key: string) => pushAnyway(project.id, key),
    meta: { suppressErrorToast: true },
    onSuccess: setState,
    onError: () => queryClient.invalidateQueries({ queryKey: githubKeys.state(project.id) }),
  });
  const unlink = useMutation({
    mutationFn: (_reason: 'disconnect' | 'pick') => disconnectGitHub(project.id),
    meta: { suppressErrorToast: true },
    onSuccess: (next, reason) => {
      setState(next);
      if (reason === 'disconnect') toast.success('Disconnected. The repository stays on GitHub.');
    },
  });
  // GC6.5: a lapsed plan pauses the link; "Comes with Starter" shows above it.
  const planPaused = !state.allowed || link.errorCode === 'plan';
  const problem = link.status !== 'active';
  const fix: Fix | null = planPaused ? null : problem ? fixFor(link) : null;
  const held = planPaused ? null : link.hold;
  const secretHold = held?.kind === 'public_secret' ? held : null;
  // GC10.5 to GC10.7: answered inside the card, with its own buttons.
  const pullHold = held && held.kind !== 'public_secret' ? held : null;
  const pushing = push.isPending || anyway.isPending || link.pending;
  const connectBusy = connect.isPending || reconciling;
  const settingsUrl = linkSettingsUrl(state, link);
  const actionError = push.error ?? anyway.error ?? unlink.error ?? connect.error;
  // GC7.6: GitHub busy keeps the link active, still retrying, with a "We'll keep trying" line.
  const notice = (problem || link.errorCode === 'unavailable') && link.lastError;

  const retryLink = (
    <button type="button" className={QUIET} onClick={() => push.mutate()} disabled={pushing}>
      {pushing ? 'Retrying' : 'Retry'}
    </button>
  );
  const checkAgain = (
    <button type="button" className={QUIET} onClick={() => push.mutate()} disabled={pushing}>
      Check again
    </button>
  );
  const external = (label: string) => (
    <Button size="sm" asChild>
      <a href={settingsUrl} target="_blank" rel="noreferrer">
        {label}
        <ArrowUpRight />
      </a>
    </Button>
  );

  let primary: ReactNode = null;
  let secondary: ReactNode = null;
  if (planPaused) {
    primary = null;
  } else if (!problem) {
    primary = (
      <Button size="sm" variant="outline" onClick={() => push.mutate()} disabled={pushing}>
        {pushing && <Loader2 className="animate-spin" />}
        Sync now
      </Button>
    );
  } else if (pullHold) {
    secondary = checkAgain;
  } else if (secretHold) {
    primary = (
      <Button
        size="sm"
        variant="outline"
        onClick={() => anyway.mutate(secretHold.key)}
        disabled={pushing}
      >
        {anyway.isPending && <Loader2 className="animate-spin" />}
        Push anyway
      </Button>
    );
    secondary = checkAgain;
  } else if (fix === 'install') {
    primary = (
      <Button size="sm" onClick={() => connect.mutate('install')} disabled={connectBusy}>
        {connect.isPending && <Loader2 className="animate-spin" />}
        Install again
      </Button>
    );
  } else if (fix === 'unsuspend') {
    primary = external('Unsuspend on GitHub');
  } else if (fix === 'reconnect') {
    primary = (
      <Button size="sm" onClick={() => connect.mutate('authorize')} disabled={connectBusy}>
        {connect.isPending && <Loader2 className="animate-spin" />}
        Reconnect
      </Button>
    );
    secondary = retryLink;
  } else if (fix === 'add') {
    primary = external('Add it on GitHub');
    secondary = retryLink;
  } else if (fix === 'pick') {
    primary = (
      <Button size="sm" onClick={() => unlink.mutate('pick')} disabled={unlink.isPending}>
        {unlink.isPending && <Loader2 className="animate-spin" />}
        Pick another
      </Button>
    );
  } else {
    primary = (
      <Button size="sm" onClick={() => push.mutate()} disabled={pushing}>
        {pushing && <Loader2 className="animate-spin" />}
        Retry
      </Button>
    );
  }

  return (
    <div className="space-y-4 pb-4 text-sm">
      {planPaused && <PlanLine />}

      <div className="rounded-xl border border-foreground/12 bg-foreground/[0.02]">
        <div className="flex items-center gap-3 p-4">
          <MarkTile className="size-9 rounded-lg" />
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <a
                href={link.repoUrl}
                target="_blank"
                rel="noreferrer"
                className="group inline-flex min-w-0 items-center gap-0.5 font-medium hover:underline"
              >
                <span className="truncate">{link.repoFullName}</span>
                <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground group-hover:text-foreground" />
              </a>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                {link.private ? <Lock className="size-3" /> : <Globe className="size-3" />}
                {link.private ? 'Private' : 'Public'}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <GitBranch className="size-3" />
                {link.branch}
              </span>
              <span aria-hidden>·</span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn(
                    'size-1.5 rounded-full',
                    problem || link.errorCode === 'unavailable'
                      ? 'bg-amber-500'
                      : link.pending
                        ? 'animate-pulse bg-amber-400'
                        : 'bg-emerald-500',
                  )}
                />
                {statusLine(link)}
              </span>
              {link.lastPull && (
                <>
                  <span aria-hidden>·</span>
                  <span>Pulled {formatRelativeTime(link.lastPull.at).toLowerCase()}</span>
                </>
              )}
              {link.lastCommitSha && link.lastCommitUrl && (
                <>
                  <span aria-hidden>·</span>
                  <a
                    href={link.lastCommitUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="font-mono hover:text-foreground"
                  >
                    {link.lastCommitSha.slice(0, 7)}
                  </a>
                </>
              )}
            </div>
          </div>
        </div>
        {(notice || !link.private) && (
          <div className="space-y-1.5 border-t border-foreground/10 px-4 py-3 text-[0.8125rem]">
            {pullHold ? (
              <PullHold
                key={`${pullHold.kind} ${pullHold.headSha}`}
                projectId={project.id}
                link={link}
                hold={pullHold}
                onAnswered={setState}
              />
            ) : (
              notice &&
              (secretHold ? (
                <SecretHold hold={secretHold} message={notice} />
              ) : (
                <p className="text-foreground/85">{notice}</p>
              ))
            )}
            {!link.private && (
              <p className="text-xs text-muted-foreground">
                This repository is public: every change shows there, even before you publish.
              </p>
            )}
          </div>
        )}
        {link.lastPull && !pullHold && (
          <div className="border-t border-foreground/10 px-4 py-3 text-[0.8125rem]">
            <LastPull key={link.lastPull.at} pull={link.lastPull} />
          </div>
        )}
      </div>

      {actionError && (
        <GitHubError
          error={actionError}
          handlers={{
            connect: connect.mutate,
            retry: push.error ? () => push.mutate() : connect.error ? connect.retry : undefined,
            busy: pushing || connect.isPending || unlink.isPending,
          }}
        />
      )}

      <p className="text-xs leading-relaxed text-muted-foreground">{twoWayNote(link.branch)}</p>

      {fix === 'reconnect' && <SignedInAs state={state} />}

      {confirmDisconnect ? (
        <Footer
          start={
            <p className="text-[0.8125rem] text-muted-foreground">
              Stop syncing? The repository stays as it is.
            </p>
          }
          end={
            <>
              <Button size="sm" variant="ghost" onClick={() => setConfirmDisconnect(false)}>
                Keep
              </Button>
              <Button
                size="sm"
                variant="destructive"
                onClick={() => unlink.mutate('disconnect')}
                disabled={unlink.isPending}
              >
                {unlink.isPending && <Loader2 className="animate-spin" />}
                Disconnect
              </Button>
            </>
          }
        />
      ) : (
        <Footer
          start={
            <button type="button" className={QUIET} onClick={() => setConfirmDisconnect(true)}>
              Disconnect
            </button>
          }
          end={
            <>
              {secondary}
              {primary}
            </>
          }
        />
      )}
    </div>
  );
}
