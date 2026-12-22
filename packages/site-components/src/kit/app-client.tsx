import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from 'react';
import type { AppQuery, AppQueryResult, AppUser } from '@repo/shared/app';
import type { CollectionName, RecordOf } from './data';
import { KitContext, type KitDemoData, useKit } from './context';
import { createLiveHub } from './live';

/** The preview's session token (RuntimeAuthService.previewSignIn). The builder shows the preview in a frame on
 * another site, where cookies may never arrive, so the kit keeps the token and sends it itself. Live sites use the
 * cookie from their emailed sign-in link and never store one. */
const SESSION_KEY = 'orngpages-session';
function storedSession(): string | null {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
}
function storeSession(token: string | null): void {
  try {
    if (token) localStorage.setItem(SESSION_KEY, token);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage blocked: the cookie (when the browser keeps it) still carries the session.
  }
}
/** A same-origin API URL that EventSource or <img> can load in the preview (they can't send the session header). */
export function withSession(url: string): string {
  const token = storedSession();
  return token ? `${url}${url.includes('?') ? '&' : '?'}session=${token}` : url;
}

/**
 * BUILDER-ENHANCEMENTS K4: a demo (an app published while still on sample data). Every data call is answered here,
 * in the visitor's browser: reads from the published samples with this visitor's changes on top, writes kept in
 * localStorage for them alone. Nothing is sent to the server. Storage blocked: changes last until the page closes.
 */
interface DemoChanges {
  created: Record<string, ({ id: string } & Record<string, unknown>)[]>;
  changed: Record<string, Record<string, unknown>>;
  removed: string[];
  signedOut: boolean;
}
const DEMO_KEY = 'orngpages-demo';
let demoSite: { data: KitDemoData; changes: DemoChanges } | null = null;
function emptyChanges(): DemoChanges {
  return { created: {}, changed: {}, removed: [], signedOut: false };
}
function loadChanges(): DemoChanges {
  try {
    const raw = localStorage.getItem(DEMO_KEY);
    return raw
      ? { ...emptyChanges(), ...(JSON.parse(raw) as Partial<DemoChanges>) }
      : emptyChanges();
  } catch {
    return emptyChanges();
  }
}
function saveChanges(): void {
  if (!demoSite) return;
  try {
    localStorage.setItem(DEMO_KEY, JSON.stringify(demoSite.changes));
  } catch {
    // Storage blocked or full: the changes last until the page closes.
  }
}
/** Set by the app runtime from the page's config: a demo publish carries its sample data. */
export function setDemo(data: KitDemoData | null | undefined): void {
  demoSite = data ? { data, changes: loadChanges() } : null;
}
/** Whether this app is a demo (the runtime shows a small note; live updates aren't needed). */
export function isDemo(): boolean {
  return demoSite !== null;
}
function demoId(): string {
  try {
    return crypto.randomUUID();
  } catch {
    return `demo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }
}
function demoRows(collection: string): ({ id: string } & Record<string, unknown>)[] {
  const { data, changes } = demoSite!;
  const removed = new Set(changes.removed);
  return [...(data.collections[collection] ?? []), ...(changes.created[collection] ?? [])]
    .filter((row) => !removed.has(row.id))
    .map((row) => {
      const patch = changes.changed[row.id];
      // A copy: the published samples stay as they were for the next read.
      return patch ? Object.assign(structuredClone(row), patch) : row;
    });
}
function demoUser(): AppUser | null {
  const user = demoSite?.data.user;
  return user && !demoSite!.changes.signedOut
    ? { id: user.id, email: user.email, role: user.role }
    : null;
}
function demoAnswer(path: string, body: unknown, method: string): unknown {
  const state = demoSite!;
  const user = demoUser();
  if (path === 'auth/me') return { user, emailsLink: false };
  if (path === 'auth/request' || path === 'auth/demo') {
    state.changes.signedOut = false;
    saveChanges();
    return { session: 'demo', user: demoUser() };
  }
  if (path === 'auth/logout') {
    state.changes.signedOut = true;
    saveChanges();
    return {};
  }
  if (path === 'auth/account') {
    state.changes = { ...emptyChanges(), signedOut: true };
    saveChanges();
    return {};
  }
  if (path === 'files') {
    const file = body as { type?: string; base64?: string };
    return {
      id: demoId(),
      url: `data:${file.type ?? 'application/octet-stream'};base64,${file.base64 ?? ''}`,
    };
  }
  const query = /^collections\/([^/]+)\/query$/.exec(path);
  if (query) {
    const collection = decodeURIComponent(query[1]!);
    return answerFrom(
      { user, collections: { [collection]: demoRows(collection) } },
      collection,
      body ?? {},
    );
  }
  const record = /^collections\/([^/]+)(?:\/([^/]+))?$/.exec(path);
  if (record) {
    if (!user) throw new Error('Sign in first.');
    const collection = decodeURIComponent(record[1]!);
    const id = record[2] ? decodeURIComponent(record[2]) : null;
    const now = new Date().toISOString();
    if (!id && method === 'POST') {
      const row = {
        ...(body as Record<string, unknown>),
        id: demoId(),
        createdAt: now,
        updatedAt: now,
        createdBy: user.id,
      };
      (state.changes.created[collection] ??= []).push(row);
      saveChanges();
      return row;
    }
    const current = id ? demoRows(collection).find((row) => row.id === id) : undefined;
    if (!id || !current) throw new Error('Not found');
    if (method === 'DELETE') {
      state.changes.removed.push(id);
      saveChanges();
      return { id };
    }
    if (method === 'GET') return current;
    state.changes.changed[id] = {
      ...state.changes.changed[id],
      ...(body as Record<string, unknown>),
      updatedAt: now,
    };
    saveChanges();
    return { ...current, ...(body as Record<string, unknown>), updatedAt: now };
  }
  throw new Error('This works once the app is set up for real people.');
}

/**
 * WRITE CHECK (2026-11-11): a refused request, with the server's own words as its message ("Suggested by must be the id
 * of one of the members"), so a screen can show the person what went wrong instead of a guess. `status` is the HTTP
 * status and `code` the API's error code (`BAD_REQUEST`, `FORBIDDEN`…).
 */
export class AppRequestError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'AppRequestError';
    this.status = status;
    this.code = code;
  }
}

/** The words of an error a hook caught: the server's message for a refused request. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const SAVE_TOAST_ID = 'orngpages-save-toast';
let saveToastTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * The builder's preview only: a save the server refused shows a small note at the bottom of the page for a few
 * seconds ("Couldn't save: …"), so a screen that swallows the error doesn't fail silently while the owner tries it.
 * Never on a live site (the hooks call it only when the kit renders in preview mode).
 */
export function showPreviewSaveError(message: string): void {
  if (typeof document === 'undefined' || !document.body) return;
  let toast = document.getElementById(SAVE_TOAST_ID);
  if (!toast) {
    toast = document.createElement('div');
    toast.id = SAVE_TOAST_ID;
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.setAttribute('data-orngpages-preview-only', '');
    Object.assign(toast.style, {
      position: 'fixed',
      left: '50%',
      bottom: '16px',
      zIndex: '2147483000',
      maxWidth: 'min(420px, calc(100vw - 32px))',
      padding: '10px 14px',
      borderRadius: '12px',
      background: 'rgba(24, 24, 27, 0.92)',
      color: '#fafafa',
      font: '500 13px/1.4 system-ui, -apple-system, sans-serif',
      boxShadow: '0 8px 24px rgba(0, 0, 0, 0.18)',
      pointerEvents: 'none',
      transition: 'opacity 180ms ease, transform 180ms ease',
      opacity: '0',
      transform: 'translate(-50%, 6px)',
    });
    document.body.append(toast);
  }
  toast.textContent = `Couldn't save: ${/[.!?]$/.test(message) ? message : `${message}.`}`;
  const shown = toast;
  requestAnimationFrame(() => {
    shown.style.opacity = '1';
    shown.style.transform = 'translate(-50%, 0)';
  });
  clearTimeout(saveToastTimer);
  saveToastTimer = setTimeout(() => {
    shown.style.opacity = '0';
    shown.style.transform = 'translate(-50%, 6px)';
    setTimeout(() => shown.remove(), 200);
  }, 6000);
}

/** Whether the kit renders in the builder's preview (a context-free render, like a test, is not). */
function usePreviewMode(): boolean {
  return useContext(KitContext)?.mode === 'preview';
}

export async function appRequest<T>(path: string, body?: unknown, method = 'POST'): Promise<T> {
  // AI-KEYS-PLAN AK3.6: AI touches no data, so a publish still on sample data runs it for real.
  if (demoSite && !path.startsWith('ai/')) {
    return demoAnswer(path, body, method) as T;
  }
  const token = storedSession();
  const response = await fetch(`/_api/v1/${path}`, {
    method,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      'X-Orngpages-App': '1',
      ...(token ? { 'X-Orngpages-Session': token } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  type Envelope = { message?: unknown; error?: { message?: unknown; code?: unknown } | string };
  let result: (T & Envelope) | null = null;
  try {
    result = (await response.json()) as T & Envelope;
  } catch {
    // Not JSON (a proxy's error page): the status says what happened.
  }
  if (!response.ok) {
    const envelope = typeof result?.error === 'object' ? result.error : undefined;
    const message =
      (typeof envelope?.message === 'string' && envelope.message) ||
      (typeof result?.message === 'string' && result.message) ||
      `The server answered ${response.status}${response.statusText ? ` (${response.statusText})` : ''}.`;
    throw new AppRequestError(
      message,
      response.status,
      typeof envelope?.code === 'string' ? envelope.code : undefined,
    );
  }
  return result as T;
}

/** Who is signed in, as the server last said. */
interface AuthSnapshot {
  user: AppUser | null;
  emailsLink: boolean | null;
  /** J5: the preview's demo member (the sample data's `$me`); the server sends it in the preview only. */
  demo?: { id: string; name: string } | null;
}

/** J5: set once the owner signed out in the builder's preview, so it stays signed out for the tab instead of signing
 * the demo member in again on the next load. */
const DEMO_OFF_KEY = 'orngpages-demo-off';
function demoOff(): boolean {
  try {
    return sessionStorage.getItem(DEMO_OFF_KEY) === '1';
  } catch {
    return false;
  }
}
function setDemoOff(off: boolean): void {
  try {
    if (off) sessionStorage.setItem(DEMO_OFF_KEY, '1');
    else sessionStorage.removeItem(DEMO_OFF_KEY);
  } catch {
    // Storage blocked: the preview signs the demo member in on each load.
  }
}
/** The builder shows the preview in a frame; a browser check opens it on its own, and keeps today's signed-out start. */
function inBuilderFrame(): boolean {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * J6: the build check renders app pages as a signed-in member sees them, with sample rows (and once with empty lists),
 * inside the render isolate. While set, `useAuth` and `useRecords` answer from it at once instead of loading.
 */
export interface RenderAs {
  user: AppUser | null;
  collections: Record<string, ({ id: string } & Record<string, unknown>)[]>;
}
let renderAs: RenderAs | null = null;
export function setRenderAs(value: RenderAs | null): void {
  renderAs = value;
}
function sortText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value) ?? '';
}
/** Numbers by size (a card's rank 10 after 2), everything else as text; empty first. */
function compareValues(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  const left = sortText(a);
  const right = sortText(b);
  return left < right ? -1 : left > right ? 1 : 0;
}
function answerFrom(as: RenderAs, collection: string, query: AppQuery) {
  let rows = [...(as.collections[collection] ?? [])];
  for (const [field, value] of Object.entries(query.where ?? {})) {
    rows = rows.filter((row) => (row[field] ?? null) === value);
  }
  const sort = query.sort ?? 'createdAt';
  const desc = sort.startsWith('-');
  const field = desc ? sort.slice(1) : sort;
  rows.sort((a, b) => compareValues(a[field], b[field]) * (desc ? -1 : 1));
  const offset = query.offset ?? 0;
  const limit = Math.min(100, query.limit ?? 25);
  return { records: rows.slice(offset, offset + limit), hasMore: rows.length > offset + limit };
}
/** CLEAN-APPS-PLAN CL2.2: the last answer is kept for the tab, so a page switch, a reload after a saved change or a
 * new component shows the signed-in page at once instead of "Loading your account…" and a sign-in flash. The server
 * still checks every request; this only decides what's on screen while it answers. */
const USER_KEY = 'orngpages-user';
function cachedAuth(): AuthSnapshot | undefined {
  try {
    const raw = sessionStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthSnapshot) : undefined;
  } catch {
    return undefined;
  }
}
let authSnapshot: AuthSnapshot | undefined =
  typeof window === 'undefined' ? undefined : cachedAuth();
let authRequest: Promise<AuthSnapshot> | null = null;
/** One `auth/me` at a time, however many components ask. A sign-in or sign-out drops the one in flight. */
function loadAuth(): Promise<AuthSnapshot> {
  if (authRequest) return authRequest;
  const request: Promise<AuthSnapshot> = appRequest<{
    user: AppUser | null;
    emailsLink?: boolean;
    demo?: AuthSnapshot['demo'];
  }>('auth/me', undefined, 'GET')
    .then(
      async (me: { user: AppUser | null; emailsLink?: boolean; demo?: AuthSnapshot['demo'] }) => {
        let user = me.user;
        // J5: the builder's preview opens signed in as the demo member, unless the owner signed out in this tab.
        if (!user && me.demo && inBuilderFrame() && !demoOff()) {
          try {
            const signed = await appRequest<{ session: string; user: AppUser }>('auth/demo', {});
            storeSession(signed.session);
            user = signed.user;
          } catch {
            // No demo member after all (the seed changed): signed out, as before.
          }
        }
        authSnapshot = { user, emailsLink: me.emailsLink ?? null, demo: me.demo ?? null };
        try {
          sessionStorage.setItem(USER_KEY, JSON.stringify(authSnapshot));
        } catch {
          // Storage blocked: the next page asks the server again.
        }
        return authSnapshot;
      },
    )
    .finally(() => {
      if (authRequest === request) authRequest = null;
    });
  authRequest = request;
  return request;
}
/**
 * BUILDER-UI-PLAN BU6.8: the preview swaps a saved version's code into a running app and renders it again, which
 * mounts every screen anew. For that re-render only, a screen starts from the last answer to its query instead of
 * blanking to "loading" (which jolted the page and moved the scroll) while it asks again. A visitor's own navigation
 * still starts fresh.
 */
const lastAnswers = new Map<string, { records: unknown[]; hasMore: boolean }>();
let warmRender = false;

/** The page's one live stream, shared by every `useLiveQuery`. */
const live = createLiveHub({
  url: (collections) =>
    withSession(`/_api/v1/live?c=${collections.map(encodeURIComponent).join(',')}`),
});

/** Set by the app runtime around its re-render with new code. */
export function setWarmRender(on: boolean): void {
  warmRender = on;
}

/** Tells every `useAuth` that the session changed, so they ask the server once more. */
function authChanged(): void {
  authRequest = null;
  lastAnswers.clear();
  // The live stream carries what this person may see: a new session opens it again.
  live.reopen();
  window.dispatchEvent(new Event('orngpages:auth'));
}
function signedOut(): void {
  storeSession(null);
  // J5: signing out in the preview stays signed out for the tab (the demo switch signs back in).
  if (authSnapshot?.demo) setDemoOff(true);
  authSnapshot = {
    user: null,
    emailsLink: authSnapshot?.emailsLink ?? null,
    demo: authSnapshot?.demo ?? null,
  };
  try {
    sessionStorage.removeItem(USER_KEY);
  } catch {
    // Nothing kept.
  }
  authChanged();
}

export function useAuth() {
  const [snapshot, setSnapshot] = useState<AuthSnapshot | undefined>(() =>
      renderAs ? { user: renderAs.user, emailsLink: false } : authSnapshot,
    ),
    [error, setError] = useState<string | null>(null);
  const refresh = useCallback(async () => {
    try {
      setSnapshot(await loadAuth());
      setError(null);
    } catch (e) {
      setError(String(e));
      setSnapshot((current) => current ?? { user: null, emailsLink: null });
    }
  }, []);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Synchronize this server/session subscription; the cached answer shows meanwhile.
    void refresh();
    const listener = () => void refresh();
    window.addEventListener('orngpages:auth', listener);
    return () => window.removeEventListener('orngpages:auth', listener);
  }, [refresh]);
  return {
    user: snapshot?.user ?? null,
    loading: snapshot === undefined,
    error,
    /** Whether signing in emails a link (live, or a preview the owner set to confirm emails); null until known. */
    emailsLink: snapshot?.emailsLink ?? null,
    /** Emails a sign-in link (`signedIn: false`), or, in a preview that signs in at once, signs in (`signedIn: true`). */
    signIn: async (email: string): Promise<{ signedIn: boolean }> => {
      const result = await appRequest<{ session?: string }>('auth/request', { email });
      if (result.session) {
        storeSession(result.session);
        authChanged();
      }
      return { signedIn: Boolean(result.session) };
    },
    signOut: async () => {
      await appRequest('auth/logout', {});
      signedOut();
    },
    deleteAccount: async () => {
      await appRequest('auth/account', undefined, 'DELETE');
      signedOut();
    },
  };
}

/**
 * `loading` is true only until the first answer (and again after a sign-in or sign-out, which drops the records).
 * Later reads (after a save, a live change or a new query) keep the records on screen and swap them when the answer
 * arrives: a screen that shows a skeleton while `loading` no longer blanks and jumps on every like or message.
 */
export function useRecords<K extends CollectionName>(collection: K, query: AppQuery = {}) {
  const serialized = JSON.stringify(query);
  const [warm] = useState(() =>
    renderAs
      ? answerFrom(renderAs, collection, query)
      : warmRender
        ? lastAnswers.get(`${collection} ${serialized}`)
        : undefined,
  );
  const [records, setRecords] = useState<RecordOf<K>[]>(
      () => (warm?.records as RecordOf<K>[] | undefined) ?? [],
    ),
    [loading, setLoading] = useState(!warm),
    [error, setError] = useState<string | null>(null),
    [hasMore, setHasMore] = useState(warm?.hasMore ?? false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++generation.current;
    try {
      const result = await appRequest<AppQueryResult<RecordOf<K>>>(
        `collections/${encodeURIComponent(collection)}/query`,
        JSON.parse(serialized),
      );
      if (current !== generation.current) return;
      lastAnswers.set(`${collection} ${serialized}`, {
        records: result.records,
        hasMore: result.hasMore,
      });
      setRecords(result.records);
      setHasMore(result.hasMore);
      setError(null);
    } catch (e) {
      // The last records stay: a failed re-read shouldn't empty a list the visitor is looking at.
      if (current === generation.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (current === generation.current) setLoading(false);
    }
  }, [collection, serialized]);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Synchronize this server/session subscription; initial loading is already true.
    void refresh();
    const listener = () => void refresh();
    const authListener = () => {
      setRecords([]);
      setLoading(true);
      void refresh();
    };
    window.addEventListener('orngpages:data', listener);
    window.addEventListener('orngpages:auth', authListener);
    return () => {
      // oxlint-disable-next-line react-hooks/exhaustive-deps -- This is a request-generation counter, not a DOM ref.
      generation.current++;
      window.removeEventListener('orngpages:data', listener);
      window.removeEventListener('orngpages:auth', authListener);
    };
  }, [refresh]);
  return { records, loading, error, hasMore, refresh };
}

export function useLiveQuery<K extends CollectionName>(collection: K, query: AppQuery = {}) {
  const result = useRecords(collection, query);
  const refreshRecords = result.refresh;
  useEffect(() => {
    // K4: a demo's changes are this visitor's alone; there's nothing live to listen to.
    if (demoSite || typeof EventSource === 'undefined') return () => undefined;
    // Every live hook on the page shares one stream (`live.ts`).
    return live.watch(collection, () => void refreshRecords());
  }, [collection, refreshRecords]);
  return result;
}

/** A select field's options are a literal union on reads, but form state holds plain strings: writes accept any
 * string (the server still checks it against the options), so `create({ gender: form.gender })` type-checks. */
type Writable<T> = T extends string
  ? string
  : T extends readonly (infer U)[]
    ? U extends string
      ? string[]
      : T
    : T;
export type RecordInput<K> = { [P in keyof RecordOf<K>]?: Writable<RecordOf<K>[P]> };

/** WRITE CHECK: a refused save's `error` (and the thrown error's `message`) is the server's own words. In the builder's
 * preview a refused save also shows a small "Couldn't save: …" note, so a screen that hides it isn't silent. */
export function useMutation<K extends CollectionName>(collection: K) {
  const preview = usePreviewMode();
  const [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null);
  const execute = async (method: string, values?: RecordInput<K>, id?: string) => {
    setPending(true);
    setError(null);
    try {
      const result = await appRequest<RecordOf<K>>(
        `collections/${encodeURIComponent(collection)}${id ? `/${encodeURIComponent(id)}` : ''}`,
        values,
        method,
      );
      window.dispatchEvent(new Event('orngpages:data'));
      return result;
    } catch (e) {
      setError(errorText(e));
      if (preview) showPreviewSaveError(errorText(e));
      throw e;
    } finally {
      setPending(false);
    }
  };
  return {
    pending,
    error,
    create: (values: RecordInput<K>) => execute('POST', values),
    update: (id: string, values: RecordInput<K>) => execute('PATCH', values, id),
    remove: (id: string) => execute('DELETE', undefined, id),
  };
}

export function useAction<T = unknown>(name: string) {
  const preview = usePreviewMode();
  const [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null);
  return {
    pending,
    error,
    // `string`, not the UUID template type `crypto.randomUUID()` infers: a key like `${a}:${b}` is valid too.
    run: async (
      input: Record<string, unknown>,
      idempotencyKey: string = crypto.randomUUID(),
    ): Promise<T> => {
      setPending(true);
      setError(null);
      try {
        const response = await appRequest<{ result: T }>(`actions/${encodeURIComponent(name)}`, {
          input,
          idempotencyKey,
        });
        window.dispatchEvent(new Event('orngpages:data'));
        return response.result;
      } catch (e) {
        setError(errorText(e));
        if (preview) showPreviewSaveError(errorText(e));
        throw e;
      } finally {
        setPending(false);
      }
    },
  };
}

/** AI-KEYS-PLAN AK3.6: what `useAI(task).run` takes. `image` is a photo `File`/`Blob` (shrunk to 1024 px first) or a
 * `data:` URL; `history` is the conversation so far, for chat-like tasks. */
export interface AIInput {
  text?: string;
  image?: Blob | string;
  history?: { role: 'user' | 'assistant'; text: string }[];
}

const AI_IMAGE_EDGE = 1024;

/** A photo as a JPEG `data:` URL at most 1024 px on its longest side, so a phone photo stays well under the limit. */
async function photoDataUrl(image: Blob): Promise<string> {
  if (typeof createImageBitmap === 'function' && typeof document !== 'undefined') {
    try {
      const bitmap = await createImageBitmap(image);
      const scale = Math.min(1, AI_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d');
      if (context) {
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close();
        return canvas.toDataURL('image/jpeg', 0.85);
      }
      bitmap.close();
    } catch {
      // Not an image the browser can draw: send it as it is and let the server say what's wrong.
    }
  }
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener(
      'load',
      () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('The photo could not be read')),
      { once: true },
    );
    reader.addEventListener(
      'error',
      () => reject(reader.error ?? new Error('The photo could not be read')),
      {
        once: true,
      },
    );
    reader.readAsDataURL(image);
  });
}

/**
 * AI-KEYS-PLAN AK3.6: runs one of the app's AI tasks (`app/ai.json`) on the platform, paid from the owner's credits.
 * `run` resolves to the task's text, or its fields; a refusal (today's limit, busy, no credits) throws its plain words,
 * also kept in `error`. No key is involved in the browser.
 */
export function useAI<T = string>(task: string) {
  const [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null),
    [result, setResult] = useState<T | null>(null);
  return {
    pending,
    error,
    result,
    run: async (input: AIInput = {}): Promise<T> => {
      setPending(true);
      setError(null);
      try {
        const image =
          input.image === undefined
            ? undefined
            : typeof input.image === 'string'
              ? input.image
              : await photoDataUrl(input.image);
        const response = await appRequest<{ result: T }>(`ai/${encodeURIComponent(task)}`, {
          ...(input.text !== undefined ? { text: input.text } : {}),
          ...(image !== undefined ? { image } : {}),
          ...(input.history !== undefined ? { history: input.history } : {}),
        });
        setResult(response.result);
        return response.result;
      } catch (e) {
        setError(errorText(e));
        throw e;
      } finally {
        setPending(false);
      }
    },
  };
}

export function useUpload() {
  const [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null);
  return {
    pending,
    error,
    upload: async (file: File, binding?: { collection: string; recordId: string }) => {
      setPending(true);
      setError(null);
      try {
        if (file.size > 1_000_000) throw new Error('Files must be under 1 MB');
        const base64 = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.addEventListener(
            'load',
            () => {
              if (typeof reader.result === 'string') resolve(reader.result.split(',')[1]!);
              else reject(new Error('File could not be read'));
            },
            { once: true },
          );
          reader.addEventListener(
            'error',
            () => reject(reader.error ?? new Error('File could not be read')),
            { once: true },
          );
          reader.readAsDataURL(file);
        });
        return await appRequest<{ id: string; url: string }>('files', {
          name: file.name,
          type: file.type,
          base64,
          ...binding,
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        throw e;
      } finally {
        setPending(false);
      }
    },
  };
}

export function useRouteParams(): Record<string, string> {
  return useKit().params ?? {};
}

/**
 * A sign-in screen on the page: while one shows, the app's frame hides its tabs (a visitor who isn't signed in has
 * nowhere to go yet) and `<html>` carries `data-orngpages-signin`. Counted, so two at once (a gate and a card) work.
 */
const SIGN_IN_ATTRIBUTE = 'data-orngpages-signin';
let signInScreens = 0;
const signInListeners = new Set<() => void>();
function setSignInScreens(next: number): void {
  signInScreens = Math.max(0, next);
  const root = typeof document === 'undefined' ? null : document.documentElement;
  if (signInScreens > 0) root?.setAttribute(SIGN_IN_ATTRIBUTE, '');
  else root?.removeAttribute(SIGN_IN_ATTRIBUTE);
  for (const listener of signInListeners) listener();
}
function subscribeSignIn(listener: () => void): () => void {
  signInListeners.add(listener);
  return () => signInListeners.delete(listener);
}

/** Marks the component as the app's sign-in screen while it's on the page (`SignIn` and the app's SignInCard). */
export function useSignInScreen(active = true): void {
  useLayoutEffect(() => {
    if (!active) return undefined;
    setSignInScreens(signInScreens + 1);
    return () => setSignInScreens(signInScreens - 1);
  }, [active]);
}

/** True while a sign-in screen is on the page: the app's frame hides its tabs and menu then. */
export function useSignInShowing(): boolean {
  return useSyncExternalStore(
    subscribeSignIn,
    () => signInScreens > 0,
    () => false,
  );
}

/** A mail icon drawn inline: the kit can't import the site's icon set. */
function MailIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}

/** Email sign-in, styled from the theme (kit-signin in the kit CSS), centred in the screen. In the preview it signs in
 * straight away. */
export function SignIn({
  title,
  description = 'Enter your email to sign in or create an account.',
  className,
}: {
  title?: string;
  description?: string;
  className?: string;
}) {
  const auth = useAuth(),
    kit = useKit(),
    // The preview signs a test account in at once, unless the owner turned on email confirmation for it.
    preview = kit.mode === 'preview' && auth.emailsLink !== true,
    heading = title ?? (kit.manifest.name ? `Sign in to ${kit.manifest.name}` : 'Sign in'),
    [email, setEmail] = useState(''),
    [sent, setSent] = useState(false),
    [pending, setPending] = useState(false),
    [error, setError] = useState('');
  useSignInScreen();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setPending(true);
    setError('');
    try {
      const { signedIn } = await auth.signIn(email);
      if (!signedIn) setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  };
  return (
    <div className="kit-signin-page">
      <section
        className={['kit-signin', className].filter(Boolean).join(' ')}
        data-section-id="app-signin"
      >
        <span className="kit-signin-icon">
          <MailIcon />
        </span>
        {sent ? (
          <>
            <h2 className="kit-signin-title">Check your email</h2>
            <output className="kit-signin-note">
              We sent a sign-in link to {email}. It works for 15 minutes.
            </output>
          </>
        ) : (
          <>
            <h2 className="kit-signin-title">{heading}</h2>
            <p className="kit-signin-note">{description}</p>
            <form className="kit-signin-form" onSubmit={(e) => void submit(e)}>
              <label className="kit-signin-label">
                Email
                <input
                  className="kit-signin-input"
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
              <button className="kit-signin-button" type="submit" disabled={pending}>
                {pending ? 'Signing in…' : preview ? 'Continue' : 'Send sign-in link'}
              </button>
              {error && (
                <p className="kit-signin-error" role="alert">
                  {error}
                </p>
              )}
            </form>
            {preview && (
              <p className="kit-signin-hint">
                Preview: you're signed in at once with a test account. Your published app emails a
                sign-in link.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
export function AppAccess({
  access,
  children,
}: {
  access: string[] | 'signed-in' | 'public';
  children: ReactNode;
}) {
  // A public page doesn't ask who's signed in: on a site without our sign-in (its own Supabase, or no Users) every
  // page load asked and got a 404 (EB1.5, 2026-12-22).
  if (access === 'public') return children;
  return <SignedInOnly access={access}>{children}</SignedInOnly>;
}

function SignedInOnly({
  access,
  children,
}: {
  access: string[] | 'signed-in';
  children: ReactNode;
}) {
  const auth = useAuth();
  // CL2.2: a quiet placeholder while the first check runs (later pages know the answer already).
  if (auth.loading)
    return (
      <output className="kit-signin-loading" aria-busy="true" aria-label="Loading your account" />
    );
  if (!auth.user) return <SignIn />;
  if (Array.isArray(access) && !access.includes(auth.user.role))
    return (
      <div className="kit-signin-page">
        <p className="kit-signin kit-signin-note" role="alert">
          You do not have access to this page.
        </p>
      </div>
    );
  return children;
}

export function AccountSettings() {
  const auth = useAuth();
  return auth.user ? (
    <section data-section-id="app-account">
      <p>{auth.user.email}</p>
      <button onClick={() => void auth.signOut()}>Sign out</button>
      <button
        onClick={() => {
          if (window.confirm('Delete your account and its data?')) void auth.deleteAccount();
        }}
      >
        Delete account
      </button>
    </section>
  ) : (
    <SignIn />
  );
}

/** The preview account switch folded to a dot, for the rest of the tab (the owner tapped "Hide"). */
const VIEW_AS_HIDDEN_KEY = 'orngpages-view-as-hidden';
function viewAsHidden(): boolean {
  try {
    return sessionStorage.getItem(VIEW_AS_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}
function storeViewAsHidden(hidden: boolean): void {
  try {
    if (hidden) sessionStorage.setItem(VIEW_AS_HIDDEN_KEY, '1');
    else sessionStorage.removeItem(VIEW_AS_HIDDEN_KEY);
  } catch {
    // Storage blocked: it shows again on the next load.
  }
}

/** Its own styles, scoped by class: the switch belongs to the builder, not the app, so the app's theme never reaches
 * it. It rests at the top centre when nothing of the app's is there, else (and once hidden) as a small tab on the right
 * edge, in the gutter beside the app's content: never over a tab bar, a dock or a header's buttons. */
const VIEW_AS_CSS = `
.orngpages-view-as{position:fixed;z-index:2147483000;display:flex;font:500 12px/1.3 system-ui,-apple-system,sans-serif;color:#fff;-webkit-font-smoothing:antialiased}
.orngpages-view-as[data-spot=top]{top:8px;left:50%;transform:translateX(-50%);flex-direction:column;align-items:center}
.orngpages-view-as[data-spot=edge]{top:50%;right:0;transform:translateY(-50%);flex-direction:row-reverse;align-items:center}
.orngpages-view-as button{font:inherit;color:inherit;margin:0;cursor:pointer;-webkit-tap-highlight-color:transparent}
.orngpages-view-as button:focus-visible{outline:2px solid rgb(255 255 255/.9);outline-offset:2px}
.orngpages-view-as-pill{display:flex;align-items:center;gap:6px;max-width:min(200px,calc(100vw - 24px));height:26px;padding:0 8px 0 4px;border:0;border-radius:999px;background:rgb(23 23 23/.72);box-shadow:0 4px 16px rgb(0 0 0/.16),inset 0 0 0 1px rgb(255 255 255/.08);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);transition:background-color .2s ease,transform .2s ease;animation:orngpages-view-as-down .28s cubic-bezier(.2,.8,.2,1)}
.orngpages-view-as-pill:hover{background:rgb(23 23 23/.86)}
.orngpages-view-as-pill:active{transform:scale(.97)}
.orngpages-view-as-face{display:flex;flex:none;align-items:center;justify-content:center;width:18px;height:18px;border-radius:999px;background:rgb(255 255 255/.18);font-size:10px;font-weight:600}
.orngpages-view-as-face[data-out]{background:transparent;box-shadow:inset 0 0 0 1.5px rgb(255 255 255/.5)}
.orngpages-view-as-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.orngpages-view-as-pill svg{flex:none;width:12px;height:12px;opacity:.6;transition:transform .2s ease}
.orngpages-view-as-pill[aria-expanded=true] svg{transform:rotate(180deg)}
.orngpages-view-as-tab{display:flex;align-items:center;justify-content:center;width:18px;height:40px;padding:0 0 0 2px;border:0;border-radius:12px 0 0 12px;background:rgb(23 23 23/.62);box-shadow:0 4px 14px rgb(0 0 0/.16),inset 0 0 0 1px rgb(255 255 255/.08);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);transition:width .2s ease,background-color .2s ease;animation:orngpages-view-as-left .28s cubic-bezier(.2,.8,.2,1)}
.orngpages-view-as-tab:hover,.orngpages-view-as-tab[aria-expanded=true]{width:22px;background:rgb(23 23 23/.82)}
.orngpages-view-as-dot{width:7px;height:7px;border-radius:999px;background:#fff}
.orngpages-view-as-dot[data-out]{background:transparent;box-shadow:inset 0 0 0 1.5px rgb(255 255 255/.8)}
.orngpages-view-as-menu{width:min(248px,calc(100vw - 48px));padding:12px;border-radius:14px;background:rgb(23 23 23/.86);box-shadow:0 12px 32px -8px rgb(0 0 0/.35),inset 0 0 0 1px rgb(255 255 255/.08);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);animation:orngpages-view-as-menu .18s cubic-bezier(.2,.8,.2,1)}
.orngpages-view-as[data-spot=top] .orngpages-view-as-menu{margin-top:6px;transform-origin:top center}
.orngpages-view-as[data-spot=edge] .orngpages-view-as-menu{margin-right:8px;transform-origin:right center}
.orngpages-view-as-title{margin:0;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.orngpages-view-as-note{margin:4px 0 0;color:rgb(255 255 255/.62);font-weight:400}
.orngpages-view-as-actions{display:flex;gap:6px;margin-top:12px}
.orngpages-view-as-actions button{flex:1;min-width:0;height:30px;padding:0 10px;border:0;border-radius:999px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:background-color .2s ease,opacity .2s ease}
.orngpages-view-as-primary{background:#fff;color:#171717 !important}
.orngpages-view-as-primary:hover{background:rgb(255 255 255/.88)}
.orngpages-view-as-quiet{background:rgb(255 255 255/.12)}
.orngpages-view-as-quiet:hover{background:rgb(255 255 255/.2)}
.orngpages-view-as-actions button:disabled{opacity:.5;cursor:default}
@keyframes orngpages-view-as-down{from{opacity:0;transform:translateY(-4px)}}
@keyframes orngpages-view-as-left{from{opacity:0;transform:translateX(6px)}}
@keyframes orngpages-view-as-menu{from{opacity:0;transform:scale(.96)}}
@media (prefers-reduced-motion:reduce){.orngpages-view-as *{animation:none !important;transition:none !important}}
`;

/** The pill's box at the top centre (a little wider than it draws, to keep clear of what's beside it). */
const TOP_SPOT = { width: 168, height: 30, top: 6 } as const;
const INTERACTIVE =
  'a,button,input,select,textarea,label,summary,[role=button],[role=link],[role=tab],[role=menuitem],[contenteditable=""],[contenteditable=true],[tabindex]:not([tabindex="-1"])';

/** Whether the top centre is free: nothing the visitor can press, and no words, under where the pill would sit. */
function topSpotClear(own: Element | null): boolean {
  const left = (window.innerWidth - TOP_SPOT.width) / 2;
  const box = {
    left,
    right: left + TOP_SPOT.width,
    top: TOP_SPOT.top,
    bottom: TOP_SPOT.top + TOP_SPOT.height,
  };
  if (left < 8) return false;
  const seen = new Set<Element>();
  for (let col = 0; col <= 6; col++) {
    for (const y of [box.top + 4, box.top + TOP_SPOT.height / 2, box.bottom - 4]) {
      const x = box.left + (TOP_SPOT.width * col) / 6;
      const hit = document
        .elementsFromPoint(x, y)
        .find(
          (element) =>
            !own?.contains(element) &&
            element !== document.documentElement &&
            element !== document.body,
        );
      if (hit) seen.add(hit);
    }
  }
  const range = document.createRange();
  for (const element of seen) {
    if (element.closest(INTERACTIVE)) return false;
    for (const node of element.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) {
        if (
          rect.right > box.left &&
          rect.left < box.right &&
          rect.bottom > box.top &&
          rect.top < box.bottom
        ) {
          return false;
        }
      }
    }
  }
  return true;
}

function ChevronDown() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.25"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

/**
 * J5: in the builder's preview of an app with sample data, a small switch: sign out to test the signed-out screens, or
 * view as the demo member again. Shown only in the builder's frame and only when the server says there's a demo member
 * (the preview: never on a live site). It rests as a small pill at the top centre when nothing of the app's is there,
 * else as a tab on the right edge; one tap opens its menu, and "Hide" tucks it into the tab for the rest of the tab.
 */
export function PreviewViewAs() {
  const auth = useAuth();
  const [framed, setFramed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [topClear, setTopClear] = useState(false);
  const root = useRef<HTMLElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the frame and the tab's choice are only known in the browser.
    setFramed(inBuilderFrame());
    setHidden(viewAsHidden());
  }, []);
  // Where it rests: checked when the page or the window changes, never while scrolling (it would hop about).
  useEffect(() => {
    if (!framed) return undefined;
    let frame = 0;
    let later = 0;
    const check = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setTopClear(topSpotClear(root.current)));
      // Once more when the new screen has settled (fonts, the first data, a sign-in that just rendered).
      window.clearTimeout(later);
      later = window.setTimeout(() => setTopClear(topSpotClear(root.current)), 700);
    };
    check();
    window.addEventListener('resize', check);
    window.addEventListener('orngpages:navigated', check);
    window.addEventListener('orngpages:auth', check);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(later);
      window.removeEventListener('resize', check);
      window.removeEventListener('orngpages:navigated', check);
      window.removeEventListener('orngpages:auth', check);
    };
  }, [framed]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  const demo = authSnapshot?.demo;
  if (!framed || !demo || auth.loading) return null;
  const asDemo = auth.user?.id === demo.id;
  const name = auth.user ? (asDemo ? demo.name : auth.user.email) : null;
  const title = name ? `Viewing as ${name}` : 'Signed out';
  const spot = !hidden && topClear ? 'top' : 'edge';
  const viewAsDemo = async () => {
    setBusy(true);
    try {
      setDemoOff(false);
      if (auth.user) await appRequest('auth/logout', {});
      const signed = await appRequest<{ session: string }>('auth/demo', {});
      storeSession(signed.session);
      authChanged();
    } finally {
      setBusy(false);
    }
  };
  const fold = (next: boolean) => {
    storeViewAsHidden(next);
    setHidden(next);
    setOpen(false);
  };
  return (
    <aside
      ref={root}
      className="orngpages-view-as"
      data-spot={spot}
      aria-label="Preview account"
      data-orngpages-preview-only=""
    >
      <style>{VIEW_AS_CSS}</style>
      {spot === 'top' ? (
        <button
          ref={trigger}
          type="button"
          className="orngpages-view-as-pill"
          aria-expanded={open}
          aria-controls="orngpages-view-as-menu"
          title="Preview account: sample data, only in your preview"
          onClick={() => setOpen((value) => !value)}
        >
          <span className="orngpages-view-as-face" data-out={name ? undefined : ''}>
            {name ? name.charAt(0).toUpperCase() : null}
          </span>
          <span className="orngpages-view-as-name">{name ?? 'Signed out'}</span>
          <ChevronDown />
        </button>
      ) : (
        <button
          ref={trigger}
          type="button"
          className="orngpages-view-as-tab"
          aria-expanded={open}
          aria-controls="orngpages-view-as-menu"
          aria-label={`Preview account: ${title}`}
          title={`Preview account: ${title}`}
          onClick={() => setOpen((value) => !value)}
        >
          <span className="orngpages-view-as-dot" data-out={name ? undefined : ''} />
        </button>
      )}
      {open ? (
        <div id="orngpages-view-as-menu" className="orngpages-view-as-menu">
          <p className="orngpages-view-as-title">{title}</p>
          <p className="orngpages-view-as-note">
            Sample data, only in your preview. Your published app starts empty.
          </p>
          <div className="orngpages-view-as-actions">
            <button
              type="button"
              className="orngpages-view-as-primary"
              disabled={busy}
              onClick={() => {
                setOpen(false);
                void (asDemo ? auth.signOut() : viewAsDemo());
              }}
            >
              {asDemo ? 'Sign out' : `View as ${demo.name}`}
            </button>
            {spot === 'top' ? (
              <button type="button" className="orngpages-view-as-quiet" onClick={() => fold(true)}>
                Hide
              </button>
            ) : hidden && topClear ? (
              <button type="button" className="orngpages-view-as-quiet" onClick={() => fold(false)}>
                Show at top
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </aside>
  );
}
