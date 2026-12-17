import {
  type CodeDiagnostic,
  type CodeSaveConfirmation,
  type CodeSaveWarning,
  type CodeTreeEntryDto,
  FOLDER_KEEP_FILE,
  isCodeFilePath,
  isGeneratedCodePath,
  PLAN_REQUIRED,
  PRODUCT_NAME,
  type Project,
  type SaveCodeFilesRequest,
  type SaveCodeFilesResponse,
} from '@repo/shared';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChevronDown,
  Code2,
  FilePlus2,
  FolderPlus,
  FolderTree,
  GitCompare,
  Lock,
  LockKeyhole,
  PanelLeftClose,
  PanelLeftOpen,
  Save,
  Search,
  X,
} from 'lucide-react';
import {
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, type NavigateFunction, useNavigate, useSearchParams } from 'react-router';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { InlineError } from '@/components/common/InlineError';
import { Button, buttonVariants } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { useDraftPrefillStore } from '@/features/agent/draft-store';
import { SideResizeHandle } from '@/features/app-shell/SideResizeHandle';
import { sideScaleStyle, useSideWidthStore } from '@/features/app-shell/side-width-store';
import { formatRelativeTime } from '@/features/agent/format-time';
import { type ProjectLiveState, useLiveStore } from '@/features/agent/live-store';
import { PanelEmpty } from '@/features/builder/PanelEmpty';
import { DownloadButton } from '@/features/code-export/DownloadButton';
import { GitHubButton } from '@/features/github/GitHubButton';
import { DESKTOP_QUERY, useMediaQuery } from '@/hooks/use-media-query';
import { isApiError } from '@/lib/api/errors';
import { queryKeys } from '@/lib/api/query-keys';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { lastAiRun, lastChangeTo, versionBefore } from './ai-changes';
import {
  codeFileQuery,
  codeTreeQuery,
  codeVersionFileQuery,
  codeVersionsQuery,
  saveCodeFiles,
  setCodeLocks,
} from './api';
import { Breadcrumbs } from './Breadcrumbs';
import { useCodeDrafts, useCodeDraftsStore } from './drafts-store';
import {
  buildTree,
  type FileInfo,
  folderLockKey,
  isKeepFile,
  joinPath,
  lockCovering,
  nameProblem,
  parentOf,
  pathsUnder,
  starterContent,
  toggleLock,
  withDefaultExtension,
} from './file-tree';
import { FileIcon, FileTree, type Naming, type TreeAction, type TreeTarget } from './FileTree';
import { QuickOpen } from './QuickOpen';
import { VSCODE_UI_FONT } from './vscode-ui';

const CodeMirrorEditor = lazy(() => import('./CodeMirrorEditor'));

const README_FILE = 'README.md';
const HOME_FILE = 'src/pages/Home.tsx';
const DEFAULT_EXPANDED = ['', 'src', 'src/pages', 'src/sections'];
const WIDE_QUERY = '(min-width: 1024px)';
const PLANS_PATH = '/billing#plans';

const isWorking = (state: ProjectLiveState | undefined) =>
  Object.keys(state?.working ?? {}).length > 0;

const FILES_HIDDEN_KEY = 'orngpages-code-files-hidden';

/** Remembered per project in this browser (a convenience; storage may be blocked). */
function readLocal<T>(key: string, fallback: T): T {
  try {
    const saved = localStorage.getItem(key);
    return saved ? (JSON.parse(saved) as T) : fallback;
  } catch {
    return fallback;
  }
}
function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Not remembered this time; nothing depends on it.
  }
}

/** `src/pages/Home.tsx` after `src/pages` moved to `src/views`. */
function movedPath(path: string, from: string, to: string): string {
  if (path === from) {
    return to;
  }
  return path.startsWith(`${from}/`) ? `${to}${path.slice(from.length)}` : path;
}

/** Can't be renamed, moved or deleted. */
const fixedEntry = (info: CodeTreeEntryDto | undefined) =>
  !!info?.managed || !!info?.protected || !!info?.generated;

/** Managed and generated files are made fresh every time, so they can't be locked. */
const lockableEntry = (info: CodeTreeEntryDto | undefined) =>
  !!info && !info.managed && !info.generated;

const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

type FileChange = SaveCodeFilesRequest['files'][number];

interface SaveVariables {
  files: FileChange[];
  summary?: string;
  confirmed?: boolean;
  /** Drafts are discarded once saved; structure changes (new, rename, delete) have none. */
  fromDrafts: boolean;
}

interface Confirming {
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  details?: string[];
  onConfirm: () => void | Promise<void>;
}

/** CE1.19: a save comes back with warnings (a secret-like key); it saved anyway, the owner decides. */
function showWarnings(warnings: CodeSaveWarning[] | undefined) {
  for (const warning of warnings ?? []) {
    toast.warning(warning.message, { description: warning.file, duration: 12_000 });
  }
}

async function copy(text: string, done: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(done);
  } catch {
    toast.error("Couldn't copy. Select the text and copy it instead.");
  }
}

/** The plan line with its upgrade link, as a toast (CE1.15). */
function planToast(message: string, navigate: NavigateFunction) {
  toast(message, { action: { label: 'See plans', onClick: () => void navigate(PLANS_PATH) } });
}

/**
 * CODE-EXPORT-PLAN CE1: the Code view, laid out like a React project in an editor. Every save goes through the same
 * build gate as the AI's edits, so a mistake shows problems here instead of breaking the site. Creating, renaming,
 * moving and deleting files save at once (one version each, undoable); text edits stay drafts until Save. A save
 * while the AI works waits for its run to end (C8.4). Drafts live in a store (and `sessionStorage`), so they survive
 * switching views and a reload (CE1.6b).
 */
export function CodeEditorPanel({ project }: { project: Project }) {
  const projectId = project.id;
  const projectSlug = project.slug;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const tree = useQuery(codeTreeQuery(projectId));
  const versions = useQuery(codeVersionsQuery(projectId));
  const wide = useMediaQuery(WIDE_QUERY);
  const tabletUp = useMediaQuery(DESKTOP_QUERY);
  // Wide screens can fold the Files sidebar away, like VS Code's; remembered in this browser.
  const [filesHidden, setFilesHiddenState] = useState(() => readLocal(FILES_HIDDEN_KEY, false));
  const filesScale = useSideWidthStore((state) => state.scales.code);
  const filesDragging = useSideWidthStore((state) => state.dragging === 'code');
  const setFilesHidden = (hidden: boolean) => {
    setFilesHiddenState(hidden);
    writeLocal(FILES_HIDDEN_KEY, hidden);
  };
  const drafts = useCodeDrafts(projectId);
  const draftActions = useCodeDraftsStore.getState();
  const [diagnostics, setDiagnostics] = useState<CodeDiagnostic[]>([]);
  const [queued, setQueued] = useState(false);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(
    () => new Set(readLocal<string[]>(`code-tree:${projectId}`, DEFAULT_EXPANDED)),
  );
  const [naming, setNaming] = useState<Naming | null>(null);
  const [quickOpen, setQuickOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [reveal, setReveal] = useState<{ path: string; line: number; nonce: number } | null>(null);
  const [mode, setMode] = useState<'edit' | 'changes' | 'review'>('edit');
  /** CE1.14: "Show changes" since this History version (its change included); null: the default for the file. */
  const [since, setSince] = useState<string | null>(null);
  /** The chat's "See the code" link: `…/code?file=<path>&changes=1`. */
  const [searchParams, setSearchParams] = useSearchParams();
  const linkedFile = searchParams.get('file');
  const linkedChanges = searchParams.get('changes') === '1';
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  /** Stops waiting for the AI's run to end (a queued save, C8.4). */
  const stopWaiting = useRef<(() => void) | null>(null);
  const cancelQueued = useCallback(() => {
    stopWaiting.current?.();
    stopWaiting.current = null;
    setQueued(false);
  }, []);
  useEffect(() => () => stopWaiting.current?.(), []);

  useEffect(() => writeLocal(`code-tree:${projectId}`, [...expanded]), [projectId, expanded]);

  const canEdit = tree.data?.canEdit !== false;
  const locks = useMemo(() => tree.data?.lockedPaths ?? [], [tree.data]);
  const serverFiles = useMemo(
    () =>
      new Map<string, CodeTreeEntryDto>((tree.data?.files ?? []).map((file) => [file.path, file])),
    [tree.data],
  );
  const infos = useMemo<FileInfo[]>(
    () =>
      (tree.data?.files ?? []).map((file) => ({
        path: file.path,
        managed: file.managed ?? false,
        protected: file.protected ?? false,
        generated: file.generated ?? false,
        page: file.page ?? false,
        image: file.image !== undefined,
      })),
    [tree.data],
  );
  const serverPaths = useMemo(() => new Set(serverFiles.keys()), [serverFiles]);
  /** What the editor can open: the server's files plus drafts (a removed file's draft included). */
  const known = useMemo(
    () => new Set([...serverPaths, ...Object.keys(drafts)]),
    [serverPaths, drafts],
  );
  const nodes = useMemo(() => buildTree(infos), [infos]);
  const visiblePaths = useMemo(
    () => infos.filter((info) => !isKeepFile(info.path)).map((info) => info.path),
    [infos],
  );
  const dirty = Object.keys(drafts);
  /** CE1.6: drafted files the AI changed too (the server copy moved on since the draft began). Contents come per
   * file, cached by hash (CE1.21), so only drafted files are fetched for this. */
  const draftedOnServer = dirty.filter((path) => serverFiles.has(path));
  const draftBases = useQueries({
    queries: draftedOnServer.map((path) =>
      codeFileQuery(projectId, path, serverFiles.get(path)!.hash),
    ),
  });
  const conflictKey = draftedOnServer
    .filter((path, index) => {
      const content = draftBases[index]?.data?.content;
      return content !== undefined && content !== drafts[path]!.base;
    })
    .join('\n');
  const conflicts = useMemo(
    () => new Set(conflictKey ? conflictKey.split('\n') : []),
    [conflictKey],
  );
  const aiRun = useMemo(() => lastAiRun(versions.data?.items ?? []), [versions.data]);
  const aiChanged = useMemo(
    () => new Set([...(aiRun?.paths ?? [])].filter((path) => serverPaths.has(path))),
    [aiRun, serverPaths],
  );

  const openTabs = tabs.filter((path) => known.has(path));
  const current = active && known.has(active) ? active : (openTabs[0] ?? null);
  const currentInfo = current ? serverFiles.get(current) : undefined;
  const currentPhoto = currentInfo?.image?.url ?? null;
  // CE1.21: the open file's content, by hash. While a newer copy loads, the older one of the same file stays.
  const currentContent = useQuery({
    ...codeFileQuery(projectId, current ?? '', currentInfo?.hash ?? ''),
    enabled: !!currentInfo && currentPhoto === null,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === current ? previous : undefined,
  });
  const serverContent = currentInfo ? currentContent.data?.content : undefined;
  const currentValue = current === null ? undefined : (drafts[current]?.content ?? serverContent);
  const currentRemoved = current !== null && !currentInfo && drafts[current]?.base != null;
  const currentLock = current ? lockCovering(locks, { path: current, kind: 'file' }) : null;
  const errorFiles = useMemo(
    () => new Set(diagnostics.flatMap((d) => (d.file ? [d.file] : []))),
    [diagnostics],
  );

  // CE1.7: open the last file of this project, else README.md, else the home page.
  useEffect(() => {
    if (active !== null || !tree.data || linkedFile) {
      return;
    }
    const remembered = readLocal<string | null>(`code-last:${projectId}`, null);
    const first = [remembered, README_FILE, HOME_FILE].find(
      (path): path is string => !!path && serverFiles.has(path),
    );
    if (first) {
      setTabs([first]);
      setActive(first);
    }
  }, [active, tree.data, projectId, serverFiles, linkedFile]);
  useEffect(() => {
    if (current) {
      writeLocal(`code-last:${projectId}`, current);
    }
  }, [current, projectId]);

  const expandTo = (path: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      next.add('');
      const parts = path.split('/');
      for (let index = 1; index <= parts.length; index += 1) {
        next.add(parts.slice(0, index).join('/'));
      }
      return next;
    });

  const openFile = (path: string) => {
    setTabs((previous) => (previous.includes(path) ? previous : [...previous, path]));
    setActive(path);
    setMode('edit');
    setSince(null);
    expandTo(parentOf(path));
    setDrawerOpen(false);
  };

  // The chat's "See the code" link opens the file, with its changes when asked; the link is then taken off the URL.
  useEffect(() => {
    if (!linkedFile || !tree.data) {
      return;
    }
    if (serverFiles.has(linkedFile) || linkedFile in drafts) {
      openFile(linkedFile);
      if (linkedChanges) {
        setMode('changes');
      }
    } else {
      toast(`${linkedFile} isn't in the code any more.`);
    }
    setSearchParams(
      (params) => {
        params.delete('file');
        params.delete('changes');
        return params;
      },
      { replace: true },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedFile, linkedChanges, tree.data]);

  const dropTab = (path: string) => {
    const index = openTabs.indexOf(path);
    const remaining = openTabs.filter((tab) => tab !== path);
    setTabs(remaining);
    if (current === path) {
      setActive(remaining[Math.min(index, remaining.length - 1)] ?? null);
    }
  };

  const closeTab = (path: string) => {
    if (!(path in drafts)) {
      dropTab(path);
      return;
    }
    setConfirming({
      title: `Discard your changes to ${path.split('/').pop()}?`,
      description: "They aren't saved yet.",
      confirmLabel: 'Discard',
      destructive: true,
      onConfirm: () => {
        draftActions.discard(projectId, [path]);
        dropTab(path);
      },
    });
  };

  // Only the open file is edited, and its server copy is loaded by then.
  const edit = (path: string, content: string) =>
    draftActions.setDraft(
      projectId,
      path,
      content,
      path === current ? (serverContent ?? null) : null,
    );

  /** CE1.5: a file that isn't open is fetched first (cached by hash). */
  const copyContents = async (path: string) => {
    const draft = drafts[path]?.content;
    const info = serverFiles.get(path);
    if (draft !== undefined || !info) {
      await copy(draft ?? '', 'Copied the file.');
      return;
    }
    if (info.image?.url) {
      await copy(info.image.url, 'Copied the image link.');
      return;
    }
    try {
      const file = await queryClient.fetchQuery(codeFileQuery(projectId, path, info.hash));
      await copy(file.content, 'Copied the file.');
    } catch {
      toast.error("Couldn't load the file. Please try again.");
    }
  };

  const onSaveError = (error: unknown) => {
    if (isApiError(error) && error.status === 409) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
      toast.error(
        'The AI changed the same file while you were editing. Review its version, then save again.',
      );
    } else if (isApiError(error) && error.status === 429) {
      toast('Too many saves, try again in a moment.');
    } else if (isApiError(error) && error.status === 403 && error.code === PLAN_REQUIRED) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.codeTree(projectId) });
      planToast('Editing code comes with Starter.', navigate);
    } else {
      toast.error("We couldn't save that. Please try again.");
    }
  };

  const save = useMutation({
    mutationFn: ({ files: changes, summary, confirmed }: SaveVariables) =>
      saveCodeFiles(projectId, {
        files: changes,
        summary,
        confirmed,
        baseVersionId: tree.data?.versionId ?? null,
      }),
    meta: { suppressErrorToast: true },
    onSuccess: (result: SaveCodeFilesResponse, variables) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.code(projectId) });
      if (result.ok) {
        setDiagnostics([]);
        if (variables.fromDrafts) {
          // Typed on while it saved? Keep that, on top of what was saved.
          const latest = useCodeDraftsStore.getState().byProject[projectId] ?? {};
          for (const change of variables.files) {
            if ('path' in change && change.content !== null) {
              if (latest[change.path]?.content === change.content) {
                draftActions.discard(projectId, [change.path]);
              } else {
                draftActions.rebase(projectId, change.path, change.content);
              }
            }
          }
          toast('Saved. Your preview is up to date.');
        }
        showWarnings(result.warnings);
        return;
      }
      if (result.confirm) {
        askToConfirm(result.confirm, variables);
        return;
      }
      setDiagnostics(result.diagnostics);
      toast.error(
        variables.fromDrafts
          ? 'Not saved: this change would break your site. See the problems below.'
          : 'Not done: that would break your site. See the problems below.',
      );
    },
    onError: onSaveError,
  });

  /** CE1.18: a save that changes who can see data waits for the owner's word, then goes again with `confirmed`. */
  const askToConfirm = (confirm: CodeSaveConfirmation, variables: SaveVariables) =>
    setConfirming({
      title: 'This changes who can see your data',
      description: confirm.message,
      details: confirm.details,
      confirmLabel: 'Save anyway',
      onConfirm: () => save.mutate({ ...variables, confirmed: true }),
    });

  const runStructure = async (changes: FileChange[], summary: string): Promise<boolean> => {
    try {
      return (await save.mutateAsync({ files: changes, summary, fromDrafts: false })).ok;
    } catch {
      return false;
    }
  };

  /** Moves change other files' imports on the server, so they wait until drafts are saved or discarded. */
  const blockedByDrafts = () => {
    if (dirty.length === 0) {
      return false;
    }
    toast.error(
      'Save or discard your changes first: moving or deleting files updates other files too.',
    );
    return true;
  };

  const isFixed = ({ path, kind }: TreeTarget) =>
    kind === 'file'
      ? !serverFiles.has(path) || fixedEntry(serverFiles.get(path))
      : pathsUnder(serverPaths, path).some((inner) => fixedEntry(serverFiles.get(inner)));

  const canLock = ({ path, kind }: TreeTarget) =>
    kind === 'file'
      ? lockableEntry(serverFiles.get(path))
      : pathsUnder(serverPaths, path).some((inner) => lockableEntry(serverFiles.get(inner)));

  const lockMutation = useMutation({
    mutationFn: (next: string[]) => setCodeLocks(projectId, next),
    meta: { suppressErrorToast: true },
    onSuccess: (result) => {
      queryClient.setQueryData(codeTreeQuery(projectId).queryKey, (previous) =>
        previous ? { ...previous, lockedPaths: result.paths } : previous,
      );
    },
    onError: (error) => {
      if (isApiError(error) && error.status === 403 && error.code === PLAN_REQUIRED) {
        void queryClient.invalidateQueries({ queryKey: queryKeys.codeTree(projectId) });
        planToast('Locking files comes with Starter.', navigate);
      } else {
        toast.error(
          isApiError(error) && error.status < 500
            ? error.message
            : "That didn't go through. Please try again.",
        );
      }
    },
  });

  const afterMove = (from: string, to: string) => {
    setTabs((previous) => previous.map((path) => movedPath(path, from, to)));
    setActive((previous) => (previous ? movedPath(previous, from, to) : previous));
    setExpanded((previous) => new Set([...previous].map((path) => movedPath(path, from, to))));
  };

  const move = async (from: TreeTarget, to: string) => {
    if (!canEdit || to === from.path || blockedByDrafts()) {
      return;
    }
    if (from.kind === 'folder' && to.startsWith(`${from.path}/`)) {
      toast.error("A folder can't go inside itself.");
      return;
    }
    const sources = from.kind === 'file' ? [from.path] : pathsUnder(serverPaths, from.path);
    const renames = sources.map((path) => ({ from: path, to: movedPath(path, from.path, to) }));
    const taken = renames.find((rename) => serverPaths.has(rename.to));
    const invalid = renames.find((rename) => !isCodeFilePath(rename.to));
    const generated = renames.find((rename) => isGeneratedCodePath(rename.to));
    if (taken || invalid || generated) {
      toast.error(
        taken
          ? `${taken.to} already exists.`
          : invalid
            ? `${invalid.to} isn't allowed: code, CSS and JSON files live under src/ (at most 6 folders deep).`
            : `${PRODUCT_NAME} makes the files in ${parentOf(generated!.to)} for the download, so yours can't go there.`,
      );
      return;
    }
    const name = from.path.split('/').pop();
    if (await runStructure(renames, `Moved ${name} to ${parentOf(to) || 'the project root'}`)) {
      afterMove(from.path, to);
      expandTo(parentOf(to));
    }
  };

  /** CE1.5: the chat starts with the file named; on phones the Chat tab comes forward. */
  const askAi = (target: TreeTarget) => {
    const text = target.kind === 'file' ? `In ${target.path}, ` : `In the folder ${target.path}/, `;
    // YOUR-AI-PLAN YA3.6: the message to the owner's own AI carries the file as a reference too.
    useDraftPrefillStore
      .getState()
      .prefill(
        text,
        projectId,
        target.kind === 'file' ? [{ type: 'file', path: target.path.slice(0, 300) }] : [],
      );
    if (!tabletUp) {
      void navigate(`/projects/${projectId}`);
    }
    requestAnimationFrame(() => document.getElementById('chat-composer')?.focus());
  };

  const onAction = (action: TreeAction, target: TreeTarget) => {
    switch (action) {
      case 'copy-contents':
        void copyContents(target.path);
        return;
      case 'copy-path':
        void copy(target.path, 'Copied the path.');
        return;
      case 'ask':
        askAi(target);
        return;
      case 'lock':
      case 'unlock': {
        const key =
          action === 'unlock'
            ? lockCovering(locks, target)
            : target.kind === 'folder'
              ? folderLockKey(target.path)
              : target.path;
        if (key) {
          lockMutation.mutate(toggleLock(locks, key, action === 'lock'));
        }
        return;
      }
      case 'new-file':
      case 'new-folder':
        expandTo(target.path);
        setNaming({ mode: action, parent: target.path });
        return;
      case 'rename':
        setNaming({ mode: 'rename', path: target.path, kind: target.kind });
        return;
      case 'delete': {
        if (blockedByDrafts()) {
          return;
        }
        const doomed =
          target.kind === 'file' ? [target.path] : pathsUnder(serverPaths, target.path);
        const count = doomed.filter((path) => !isKeepFile(path)).length;
        setConfirming({
          title:
            target.kind === 'file'
              ? `Delete ${target.path.split('/').pop()}?`
              : `Delete the folder ${target.path}?`,
          description:
            target.kind === 'file'
              ? 'You can undo it with Undo.'
              : `This deletes ${count} file${count === 1 ? '' : 's'}. You can undo it with Undo.`,
          confirmLabel: 'Delete',
          destructive: true,
          // Tabs of deleted files close by themselves (only files that exist are shown).
          onConfirm: () =>
            void runStructure(
              doomed.map((path) => ({ path, content: null })),
              `Deleted ${target.path.split('/').pop()}`,
            ),
        });
      }
    }
  };

  const onNameSubmit = async (typed: string) => {
    const request = naming;
    setNaming(null);
    if (!request) {
      return;
    }
    if (request.mode === 'rename') {
      const to = joinPath(parentOf(request.path), typed);
      const others = new Set(
        [...serverPaths].filter(
          (path) => path !== request.path && !path.startsWith(`${request.path}/`),
        ),
      );
      const problem = nameProblem(typed, to, others, request.kind);
      if (problem) {
        toast.error(problem);
        return;
      }
      await move({ path: request.path, kind: request.kind }, to);
      return;
    }
    const name = request.mode === 'new-file' ? withDefaultExtension(typed) : typed;
    const target = joinPath(request.parent, name);
    if (isGeneratedCodePath(request.mode === 'new-folder' ? `${target}/` : target)) {
      toast.error(`${PRODUCT_NAME} makes this path for the download, so it's read-only.`);
      return;
    }
    const problem = nameProblem(
      name,
      target,
      serverPaths,
      request.mode === 'new-file' ? 'file' : 'folder',
    );
    if (problem) {
      toast.error(problem);
      return;
    }
    if (request.mode === 'new-folder') {
      if (
        await runStructure(
          [{ path: `${target}/${FOLDER_KEEP_FILE}`, content: '' }],
          `Created the ${name} folder`,
        )
      ) {
        expandTo(target);
      }
      return;
    }
    if (
      await runStructure([{ path: target, content: starterContent(target) }], `Created ${name}`)
    ) {
      openFile(target);
    }
  };

  const saveDrafts = useCallback(() => {
    const latest = useCodeDraftsStore.getState().byProject[projectId] ?? drafts;
    save.mutate({
      files: Object.entries(latest).map(([path, draft]) => ({ path, content: draft.content })),
      fromDrafts: true,
    });
  }, [drafts, projectId, save]);

  const onSave = useCallback(() => {
    if (!canEdit || dirty.length === 0 || save.isPending || stopWaiting.current) {
      return;
    }
    if (conflicts.size > 0) {
      const first = [...conflicts][0]!;
      openFile(first);
      setMode('review');
      toast('The AI changed this file too. Review its version first.');
      return;
    }
    if (!isWorking(useLiveStore.getState().byProject[projectId])) {
      saveDrafts();
      return;
    }
    setQueued(true);
    toast("The AI is making changes. Your save goes through when it's done.");
    stopWaiting.current = useLiveStore.subscribe((state) => {
      if (!isWorking(state.byProject[projectId])) {
        cancelQueued();
        saveDrafts();
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, dirty.length, save.isPending, conflicts, projectId, cancelQueued, saveDrafts]);

  // CE1.10: Cmd/Ctrl+S saves and Cmd/Ctrl+P finds a file, only while the Code view is open (it's mounted only then).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return;
      }
      const key = event.key.toLowerCase();
      if (key === 's') {
        event.preventDefault();
        onSave();
      } else if (key === 'p') {
        event.preventDefault();
        setQuickOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onSave]);

  // CE1.7: nothing to show until the first build has made the code.
  if (project.firstSiteReady === false) {
    return (
      <div className="flex min-h-0 flex-1 items-center justify-center bg-lifted">
        <PanelEmpty
          icon={Code2}
          title="Your code appears once the first build finishes"
          description="Watch it come together in the chat. It shows up here when it's done."
          className="bg-transparent"
        />
      </div>
    );
  }
  if (tree.isPending) {
    return <CodeSkeleton />;
  }
  if (tree.isError) {
    return (
      <div className="flex min-h-0 flex-1 items-start justify-center bg-lifted p-6">
        <InlineError
          className="max-w-md"
          title="Your code didn't load"
          message="Check your connection and try again."
          onRetry={() => void tree.refetch()}
        />
      </div>
    );
  }

  const newTarget = current ? parentOf(current) || 'src' : 'src';
  const currentConflict = current !== null && conflicts.has(current);
  const readOnly = !canEdit || !!currentInfo?.managed || !!currentInfo?.generated;
  // CE1.14: what "Show changes" compares against. By default: before the AI's last run when it changed this file,
  // else before the file's last change. The picker goes back through History's versions.
  const versionItems = versions.data?.items ?? [];
  const lastChange = current ? lastChangeTo(versionItems, current) : null;
  const changeable =
    current !== null &&
    !!currentInfo &&
    !currentInfo.managed &&
    !currentInfo.generated &&
    !currentInfo.image &&
    (aiChanged.has(current) || lastChange !== null);
  const picked = since ? versionItems.find((version) => version.id === since) : undefined;
  const pickedBase = picked ? versionBefore(versionItems, picked.id) : undefined;
  const lastChangeBase = lastChange ? versionBefore(versionItems, lastChange.id) : undefined;
  const changesBase: { versionId: string | null } | null =
    picked && pickedBase !== undefined
      ? { versionId: pickedBase }
      : current !== null && aiChanged.has(current)
        ? { versionId: aiRun?.beforeVersionId ?? null }
        : lastChangeBase !== undefined
          ? { versionId: lastChangeBase }
          : null;
  const showChanges = mode === 'changes' && changeable && changesBase !== null;
  const reviewing = mode === 'review' && currentConflict;
  const sinceValue =
    since ?? (current !== null && aiChanged.has(current) ? '' : (lastChange?.id ?? ''));

  const goToKeys = `${isMac() ? '⌘' : 'Ctrl+'}P`;
  const explorer = (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-8 shrink-0 items-center gap-0.5 px-3">
        <span
          className={cn(
            'mr-auto text-[11px] font-medium tracking-wide text-muted-foreground uppercase',
            VSCODE_UI_FONT,
          )}
        >
          Files
        </span>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Go to file (${goToKeys})`}
          title={`Go to file (${goToKeys})`}
          onClick={() => {
            // On phones the Files drawer makes room for the search.
            setDrawerOpen(false);
            setQuickOpen(true);
          }}
        >
          <Search aria-hidden />
        </Button>
        {canEdit && (
          <>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="New file"
              title="New file"
              onClick={() => onAction('new-file', { path: newTarget, kind: 'folder' })}
            >
              <FilePlus2 aria-hidden />
            </Button>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="New folder"
              title="New folder"
              onClick={() => onAction('new-folder', { path: newTarget, kind: 'folder' })}
            >
              <FolderPlus aria-hidden />
            </Button>
          </>
        )}
        {wide && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Hide files"
            title="Hide files"
            onClick={() => setFilesHidden(true)}
          >
            <PanelLeftClose aria-hidden />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto pb-3">
        <FileTree
          rootName={projectSlug}
          nodes={nodes}
          expanded={expanded}
          onToggle={(folder) =>
            setExpanded((previous) => {
              const next = new Set(previous);
              if (!next.delete(folder)) {
                next.add(folder);
              }
              return next;
            })
          }
          active={current}
          dirty={new Set(dirty)}
          errors={errorFiles}
          aiChanged={aiChanged}
          locks={locks}
          canEdit={canEdit}
          naming={naming}
          onNameSubmit={(name) => void onNameSubmit(name)}
          onNameCancel={() => setNaming(null)}
          onOpen={openFile}
          onAction={onAction}
          isFixed={isFixed}
          canLock={canLock}
          onMove={(from, folder) => void move(from, joinPath(folder, from.path.split('/').pop()!))}
        />
      </div>
    </div>
  );

  const saveLabel = queued
    ? 'Saving after the AI…'
    : save.isPending && save.variables?.fromDrafts
      ? 'Checking…'
      : `Save${dirty.length > 1 ? ` ${dirty.length} files` : ''}`;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 bg-lifted">
      {wide ? (
        // Folds away like the app's left sidebar: the width closes while the content fades and drifts left.
        // Drags a quarter wider like the other side panels; long names still scroll sideways inside it.
        <nav
          aria-label="Files"
          inert={filesHidden}
          style={sideScaleStyle(filesScale)}
          className={cn(
            'relative shrink-0 bg-rail transition-[width] duration-500 ease-smooth motion-reduce:transition-none',
            filesHidden ? 'w-0 overflow-hidden' : 'w-side-panel-scaled border-r border-separator',
            filesDragging && 'transition-none',
          )}
        >
          <div
            className={cn(
              'h-full w-side-panel-scaled overflow-hidden transition-[opacity,translate] duration-500 ease-smooth motion-reduce:transition-none',
              filesHidden ? '-translate-x-6 opacity-0' : 'translate-x-0 opacity-100',
            )}
          >
            {explorer}
          </div>
          {!filesHidden && <SideResizeHandle panel="code" />}
        </nav>
      ) : (
        <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
          <SheetContent side="left" className="w-72 gap-0 bg-rail p-0" showCloseButton={false}>
            <SheetTitle className="sr-only">Files</SheetTitle>
            <nav aria-label="Files" className="h-full">
              {explorer}
            </nav>
          </SheetContent>
        </Sheet>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* VS Code's editor bar: open files as tabs (from tablets up; phones pick from the Files drawer), then the
            editor's actions at its right end. */}
        {(!wide || filesHidden || openTabs.length > 0 || dirty.length > 0) && (
          <div className="flex h-8 shrink-0 items-stretch shadow-[inset_0_-1px_0_var(--color-separator)]">
            {wide && filesHidden && (
              <Button
                variant="ghost"
                size="icon-xs"
                className="my-auto ml-1.5 text-muted-foreground"
                aria-label="Show files"
                title="Show files"
                onClick={() => setFilesHidden(false)}
              >
                <PanelLeftOpen aria-hidden />
              </Button>
            )}
            {!wide && (
              <Button
                variant="ghost"
                size="sm"
                className="my-auto ml-1.5 h-6 px-2 text-muted-foreground"
                aria-label="Files"
                title="Files"
                onClick={() => setDrawerOpen(true)}
              >
                <FolderTree aria-hidden />
                {!tabletUp && 'Files'}
              </Button>
            )}
            {tabletUp ? (
              <div
                role="tablist"
                aria-label="Open files"
                className="flex min-w-0 flex-1 [scrollbar-width:none] overflow-x-auto [&::-webkit-scrollbar]:hidden"
              >
                {openTabs.map((path) => {
                  const selected = path === current;
                  return (
                    <div
                      key={path}
                      role="tab"
                      aria-selected={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => {
                        setActive(path);
                        setMode('edit');
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          setActive(path);
                        }
                      }}
                      onAuxClick={(event) => {
                        if (event.button === 1) {
                          event.preventDefault();
                          closeTab(path);
                        }
                      }}
                      title={path}
                      className={cn(
                        'group relative flex shrink-0 cursor-pointer items-center gap-1.5 border-r border-separator pr-1.5 pl-2.5 text-[13px] transition-colors',
                        VSCODE_UI_FONT,
                        selected
                          ? 'bg-background text-foreground'
                          : 'text-muted-foreground hover:text-foreground',
                        errorFiles.has(path) && 'text-destructive',
                      )}
                    >
                      <FileIcon name={path} managed={!!serverFiles.get(path)?.managed} />
                      {serverFiles.get(path)?.managed && <Lock aria-hidden className="size-3" />}
                      {path.split('/').pop()}
                      <button
                        type="button"
                        aria-label={`Close ${path}`}
                        onClick={(event) => {
                          event.stopPropagation();
                          closeTab(path);
                        }}
                        className="grid size-4 place-items-center rounded hover:bg-mist"
                      >
                        {path in drafts && (
                          <span
                            aria-label="unsaved"
                            className="size-2 rounded-full bg-warning group-hover:hidden"
                          />
                        )}
                        <X
                          aria-hidden
                          className={cn(
                            'size-3',
                            path in drafts
                              ? 'hidden group-hover:block'
                              : 'opacity-0 group-hover:opacity-100',
                            selected && !(path in drafts) && 'opacity-100',
                          )}
                        />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex-1" />
            )}
            <div className="flex shrink-0 items-center gap-0.5 pr-1.5 pl-1">
              {!tabletUp && (
                // CE1.8: Download and GitHub sit in this bar on phones (the top bar has no room).
                <>
                  <DownloadButton project={project} compact />
                  <GitHubButton project={project} compact />
                </>
              )}
              {changeable && !currentConflict && (
                <Button
                  variant="ghost"
                  size="icon-xs"
                  className="size-[22px] text-muted-foreground aria-pressed:bg-foreground/[0.07] aria-pressed:text-foreground"
                  aria-pressed={showChanges}
                  aria-label={showChanges ? 'Hide changes' : 'Show changes'}
                  onClick={() => setMode(showChanges ? 'edit' : 'changes')}
                  title={`${showChanges ? 'Hide' : 'Show'} ${
                    aiChanged.has(current)
                      ? 'what the AI changed in this file in its last run'
                      : 'what changed in this file'
                  }`}
                >
                  <GitCompare aria-hidden />
                </Button>
              )}
              {dirty.length > 0 && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-[22px] text-muted-foreground"
                  onClick={() =>
                    setConfirming({
                      title: 'Discard your unsaved changes?',
                      description: `${dirty.length} file${dirty.length === 1 ? '' : 's'} go back to the saved version.`,
                      confirmLabel: 'Discard',
                      destructive: true,
                      onConfirm: () => {
                        draftActions.discard(projectId);
                        setDiagnostics([]);
                        cancelQueued();
                      },
                    })
                  }
                >
                  Discard
                </Button>
              )}
              {canEdit && dirty.length > 0 && (
                <Button
                  variant="ghost"
                  size="xs"
                  className="h-[22px] animate-rise bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary"
                  onClick={onSave}
                  disabled={save.isPending || queued}
                  title={`Save (${isMac() ? '⌘' : 'Ctrl+'}S)`}
                >
                  <Save aria-hidden /> {saveLabel}
                </Button>
              )}
            </div>
          </div>
        )}

        {current && (
          <Breadcrumbs rootName={projectSlug} path={current} nodes={nodes} onOpen={openFile} />
        )}

        {!canEdit && (
          // CE1.15: viewing works on every plan; editing comes with a plan.
          <Note>
            <span className="flex-1">
              Editing code comes with Starter.
              {dirty.length > 0 && ' Your unsaved changes are still here to copy.'}
            </span>
            <Link
              to={PLANS_PATH}
              className={cn(buttonVariants({ variant: 'outline', size: 'xs' }), 'shrink-0')}
            >
              See plans
            </Link>
          </Note>
        )}
        {currentInfo?.generated && (
          // CE1.4: the download's own files, shown as they'll be in it.
          <Note icon={<Lock aria-hidden className="size-3.5 shrink-0" />}>
            Generated by {PRODUCT_NAME}, read-only.{' '}
            {current?.startsWith('orngpages/')
              ? 'The site kit, bundled so the project runs on its own.'
              : 'Each download makes it fresh.'}
          </Note>
        )}
        {currentInfo?.exportPath && (
          <Note>In the download, this file is {currentInfo.exportPath}.</Note>
        )}
        {currentInfo?.exportChanged && !currentInfo.exportPath && (
          <Note>
            The download adjusts a few lines here so it runs on its own (photo links, the Tailwind
            import).
          </Note>
        )}
        {showChanges && current && (
          // CE1.14: how far back the diff goes, from History's versions.
          <Note icon={<GitCompare aria-hidden className="size-3.5 shrink-0" />}>
            <span>Changes since</span>
            <DropdownMenu>
              <DropdownMenuTrigger
                className="flex max-w-72 min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-foreground transition-colors hover:bg-background"
                aria-label="Compare with an earlier version"
              >
                <span className="truncate">
                  {picked
                    ? picked.summary
                    : aiChanged.has(current)
                      ? "the AI's last run"
                      : (lastChange?.summary ?? 'its last change')}
                </span>
                <ChevronDown aria-hidden className="size-3 shrink-0" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-80 w-80 overflow-y-auto">
                <DropdownMenuRadioGroup
                  value={sinceValue}
                  onValueChange={(value) => setSince(value || null)}
                >
                  {aiChanged.has(current) && (
                    <DropdownMenuRadioItem value="">The AI&apos;s last run</DropdownMenuRadioItem>
                  )}
                  {versionItems
                    .filter((version) => versionBefore(versionItems, version.id) !== undefined)
                    .map((version) => (
                      <DropdownMenuRadioItem key={version.id} value={version.id}>
                        <span
                          className={cn(
                            'min-w-0 flex-1 truncate',
                            !version.paths.includes(current) && 'text-muted-foreground',
                          )}
                        >
                          {version.summary}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {formatRelativeTime(version.createdAt)}
                        </span>
                      </DropdownMenuRadioItem>
                    ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </Note>
        )}
        {currentInfo?.managed && (
          <Note icon={<Lock aria-hidden className="size-3.5 shrink-0" />}>
            Generated by {PRODUCT_NAME}, read-only.{' '}
            {current === 'src/App.tsx'
              ? 'It is rebuilt from site.json whenever the pages change: add or remove pages there (or ask the AI).'
              : 'It describes how this project runs on your own computer with Vite; the live site is built without it.'}
          </Note>
        )}
        {currentLock && !currentInfo?.managed && (
          <Note icon={<LockKeyhole aria-hidden className="size-3.5 shrink-0" />}>
            The AI can read this file but won't change it.
          </Note>
        )}
        {currentConflict && (
          // CE1.6: the AI changed a file the owner is editing.
          <Note tone="warning">
            <span className="flex-1">
              {reviewing
                ? "The AI's lines show as removed. Take back what you want, then press Done."
                : 'The AI changed this file too: review its version or keep yours.'}
            </span>
            {reviewing ? (
              <Button
                size="xs"
                onClick={() => {
                  draftActions.rebase(projectId, current, serverContent ?? null);
                  setMode('edit');
                }}
              >
                Done
              </Button>
            ) : (
              <>
                <Button size="xs" variant="outline" onClick={() => setMode('review')}>
                  Review
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => draftActions.rebase(projectId, current, serverContent ?? null)}
                >
                  Keep mine
                </Button>
                <Button
                  size="xs"
                  variant="ghost"
                  onClick={() => draftActions.discard(projectId, [current])}
                >
                  Use the AI's
                </Button>
              </>
            )}
          </Note>
        )}
        {currentRemoved && (
          <Note tone="warning">
            <span className="flex-1">
              This file was removed. Saving your changes creates it again.
            </span>
            <Button
              size="xs"
              variant="ghost"
              onClick={() => draftActions.discard(projectId, [current])}
            >
              Discard
            </Button>
          </Note>
        )}

        <div className="min-h-0 flex-1 overflow-hidden bg-background">
          {current && currentInfo?.image ? (
            // CE1.4: images show as a thumbnail, not text.
            <ImagePreview
              path={current}
              url={currentPhoto}
              svg={currentPhoto === null ? serverContent : undefined}
              size={currentInfo.size}
            />
          ) : current && currentValue === undefined ? (
            currentContent.isError ? (
              <div className="p-4">
                <InlineError
                  title="This file didn't load"
                  onRetry={() => void currentContent.refetch()}
                />
              </div>
            ) : (
              <EditorSkeleton />
            )
          ) : current ? (
            <Suspense fallback={<EditorSkeleton />}>
              <ChangesEditor
                key={`${current}:${showChanges ? `changes:${changesBase?.versionId}` : reviewing ? 'review' : 'edit'}`}
                projectId={projectId}
                path={current}
                value={currentValue ?? ''}
                readOnly={readOnly}
                label={`${current}${readOnly ? ', read-only' : currentLock ? ', locked from the AI' : ''}`}
                reveal={reveal?.path === current ? reveal : null}
                onChange={(value) => edit(current, value)}
                changesFrom={showChanges ? changesBase : null}
                reviewAgainst={reviewing ? (serverContent ?? '') : undefined}
              />
            </Suspense>
          ) : (
            <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted-foreground">
              {wide ? 'Pick a file on the left, or press ' : 'Open Files, or press '}
              {isMac() ? '⌘' : 'Ctrl+'}P to find one.
            </div>
          )}
        </div>
        {diagnostics.length > 0 && (
          <div
            role="alert"
            className="max-h-40 shrink-0 overflow-y-auto border-t border-destructive/25 bg-destructive/5 px-3 py-2 font-mono text-xs text-destructive"
          >
            <div className="mb-1 flex items-center justify-between font-sans font-medium">
              Not saved: fix these first
              <button
                type="button"
                aria-label="Hide problems"
                className="rounded p-0.5 hover:bg-destructive/10"
                onClick={() => setDiagnostics([])}
              >
                <X className="size-3.5" />
              </button>
            </div>
            {diagnostics.map((d, index) => (
              <button
                // oxlint-disable-next-line react/no-array-index-key -- diagnostics have no identity of their own
                key={index}
                type="button"
                className="block w-full text-left hover:underline"
                onClick={() => {
                  if (d.file && known.has(d.file)) {
                    openFile(d.file);
                    if (d.line) {
                      setReveal({ path: d.file, line: d.line, nonce: Date.now() });
                    }
                  }
                }}
              >
                {d.file ?? 'site'}
                {d.line ? `:${d.line}` : ''}: {d.message}
              </button>
            ))}
          </div>
        )}
      </div>

      <QuickOpen
        open={quickOpen}
        onOpenChange={setQuickOpen}
        paths={visiblePaths}
        onPick={openFile}
      />
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={confirming?.title ?? ''}
        description={confirming?.description}
        confirmLabel={confirming?.confirmLabel}
        destructive={confirming?.destructive}
        onConfirm={() => confirming?.onConfirm()}
      >
        {confirming?.details && confirming.details.length > 0 && (
          <ul className="flex flex-col gap-1 rounded-lg bg-mist/60 px-3 py-2 text-sm">
            {confirming.details.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
      </ConfirmDialog>
    </div>
  );
}

/** A slim line above the editor: a lock, the plan, a conflict. Plain notes read as part of the editor, quietly. */
function Note({
  children,
  icon,
  tone = 'muted',
}: {
  children: ReactNode;
  icon?: ReactNode;
  tone?: 'muted' | 'warning';
}) {
  return (
    <div
      className={cn(
        'flex shrink-0 animate-rise items-start gap-1.5 px-3 text-xs sm:px-4',
        tone === 'warning'
          ? 'border-y border-warning/20 bg-warning-soft py-1.5 text-warning-soft-foreground'
          : 'bg-background pb-1 text-[11.5px] text-muted-foreground [&>svg]:mt-[3px] [&>svg]:size-3',
      )}
    >
      {icon}
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">{children}</div>
    </div>
  );
}

/**
 * The editor, or (CE1.14) the file's diff since before the AI's last run, or (CE1.6) a review of the AI's version
 * against the owner's draft. Diffs load the old files only when asked.
 */
function ChangesEditor({
  projectId,
  path,
  changesFrom,
  reviewAgainst,
  ...editor
}: {
  projectId: string;
  path: string;
  value: string;
  readOnly: boolean;
  label: string;
  reveal: { line: number; nonce: number } | null;
  onChange: (value: string) => void;
  changesFrom: { versionId: string | null } | null;
  reviewAgainst?: string;
}) {
  const versionId = changesFrom?.versionId ?? null;
  const before = useQuery({
    ...codeVersionFileQuery(projectId, versionId ?? '', path),
    enabled: changesFrom !== null && versionId !== null,
  });
  if (changesFrom) {
    if (versionId !== null && before.isPending) {
      return <EditorSkeleton />;
    }
    if (before.isError) {
      return (
        <div className="p-4">
          <InlineError title="The changes didn't load" onRetry={() => void before.refetch()} />
        </div>
      );
    }
    // Null: the file wasn't there yet, so all of it is new.
    const original = before.data?.content ?? '';
    return <CodeMirrorEditor path={path} original={original} {...editor} />;
  }
  if (reviewAgainst !== undefined) {
    return <CodeMirrorEditor path={path} original={reviewAgainst} mergeControls {...editor} />;
  }
  return <CodeMirrorEditor path={path} {...editor} />;
}

function formatSize(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`;
}

/** CE1.4: a photo from its address, or an SVG from its own text; never shown as text. */
function ImagePreview({
  path,
  url,
  svg,
  size,
}: {
  path: string;
  url: string | null;
  svg: string | undefined;
  size: number | null;
}) {
  const name = path.split('/').pop()!;
  const src =
    url ??
    (svg === undefined ? null : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 overflow-auto p-6">
      {src ? (
        <img
          src={src}
          alt={name}
          className="max-h-[60vh] max-w-full animate-rise rounded-lg border border-separator bg-mist/40 object-contain"
        />
      ) : (
        <Skeleton className="size-40 rounded-lg" />
      )}
      <p className="font-mono text-xs text-muted-foreground">
        {name}
        {size !== null && ` · ${formatSize(size)}`}
      </p>
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-4" aria-hidden>
      {[72, 56, 64, 40, 80, 48].map((width) => (
        <Skeleton key={width} className="h-3.5" style={{ width: `${width}%` }} />
      ))}
    </div>
  );
}

/** CE1.7: the layout's shape while the files load. */
function CodeSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 bg-lifted" aria-busy aria-label="Loading your code">
      <div className="hidden w-side-panel shrink-0 flex-col gap-2 border-r border-separator bg-rail p-4 lg:flex">
        {[60, 75, 50, 70, 45, 65].map((width) => (
          <Skeleton key={width} className="h-3.5" style={{ width: `${width}%` }} />
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="h-8 border-b border-separator" />
        <EditorSkeleton />
      </div>
    </div>
  );
}
