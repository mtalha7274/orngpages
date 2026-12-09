import { PREVIEW_RELOAD_EVENT } from './reload-preview';
import type { CodePreviewDto, EditableElement } from '@repo/shared';
import { type CSSProperties, useEffect, useMemo, useRef, useState } from 'react';
import { InlineError } from '@/components/common/InlineError';
import { vendorScriptUrl } from '@/features/code/api';
import { cn } from '@/lib/utils';
import {
  PREVIEW_DEVICE_SIZES,
  PREVIEW_DEVICE_WIDTHS,
  type PreviewDevice,
  type PreviewFrameMode,
  type PreviewCommand,
  type PreviewHighlightRequest,
  type PreviewRect,
  type PreviewTool,
} from './preview-types';

const SOURCE = 'orngpages-preview';
const VERSION = 1;
const READY_TIMEOUT_MS = 15_000;
/** The real-URL preview gets this long to say it's ready before the builder falls back to the in-browser one (e.g. a
 * preview domain that doesn't resolve on this network). */
const URL_READY_TIMEOUT_MS = 8_000;
/** Where the fallback can't run (`inBrowserPreviewWorks`), the real-URL preview is the only one: it gets this long in
 * all (a first render on the server can be slow) before the frame says it didn't load and offers a retry. */
const URL_ONLY_READY_TIMEOUT_MS = 30_000;
const URL_RETRY_MS = 10_000;
const URL_RETRY_LIMIT = 3;
const THUMBNAIL_PAGE_HEIGHT = 2600;
const EMPTY_IDS: string[] = [];
const EMPTY_COMMANDS: PreviewCommand[] = [];

export type CodePreviewMessage =
  | { type: 'preview:ready'; payload: Record<string, never> }
  | { type: 'preview:rendered'; payload: { contentVersion: number } }
  /** The Select tool picked an element; `rect` is already in this frame's own coordinates. */
  | {
      type: 'preview:element-selected';
      payload: EditableElement & { rect: PreviewRect | null; additive: boolean };
    }
  /** The selected element moved (scroll, resize), in this frame's coordinates; null when it's gone. */
  | { type: 'preview:selection-rect'; payload: { rect: PreviewRect | null } }
  | { type: 'preview:selection-cleared'; payload: Record<string, never> }
  | { type: 'preview:remove-requested'; payload: Record<string, never> }
  /** The Text tool finished an edit: save `after` in place of the element's text. */
  | {
      type: 'preview:text-commit';
      payload: {
        id: number;
        element: EditableElement;
        after: string;
        /** Where the elements around the words were written, nearest first. */
        sourceChain?: string[];
        /** The page the preview showed. */
        pagePath?: string;
      };
    }
  /** Esc in the page with nothing selected: put the tool away. */
  | { type: 'preview:tool-exited'; payload: Record<string, never> }
  | { type: 'preview:navigation-blocked'; payload: { href: string } }
  | { type: 'preview:page-changed'; payload: { path: string } }
  /** EDIT-MODE-FLICKER fix 4: where the page is scrolled, kept here for a reload onto a new preview address. */
  | { type: 'preview:scroll'; payload: { top: number } }
  | { type: 'preview:error'; payload: { message: string } };

interface CodePreviewFrameProps {
  preview: CodePreviewDto | null;
  title: string;
  mode?: PreviewFrameMode;
  device?: PreviewDevice;
  /** The page to show (`/`, `/services`); the iframe also navigates itself when a visitor clicks a link. */
  path?: string;
  /** Select or Text from the builder's floating toolbar: clicks pick or edit instead of following links. */
  tool?: PreviewTool;
  highlight?: PreviewHighlightRequest | null;
  editingSectionIds?: string[];
  reloadToken?: number;
  /** One-off instructions for the page, each sent once (by its `nonce`), in order. */
  commands?: PreviewCommand[];
  className?: string;
  /** Pixels kept free under a full-width page for the floating edit toolbar (phones, where the page's own tab bar
   * sits at the bottom and the toolbar would cover it). */
  toolbarRoom?: number;
  onMessage?: (message: CodePreviewMessage) => void;
}

let canEvaluate: boolean | undefined;

/**
 * Whether the in-browser fallback can run here. A `srcdoc` frame inherits this page's CSP, and its runtime evaluates the
 * site bundle as a string, so where the page forbids `'unsafe-eval'` (the production dashboard) it can only fail
 * ("Evaluating a string as JavaScript violates the following Content Security Policy directive"). Checked once, and
 * only when a fallback is about to happen, so the dashboard doesn't log a CSP violation on every load.
 */
function inBrowserPreviewWorks(): boolean {
  if (canEvaluate === undefined) {
    try {
      // oxlint-disable-next-line typescript/no-implied-eval -- a probe of the CSP, evaluating a constant
      canEvaluate = new Function('return true')() === true;
    } catch {
      canEvaluate = false;
    }
  }
  return canEvaluate;
}

/** The iframe document: the pinned site runtime plus its preview agent. Site code arrives later by postMessage. */
function shellDocument(vendorUrl: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"></head><body><div id="root"></div><script src="${vendorUrl}"></script></body></html>`;
}

function send(frame: HTMLIFrameElement | null, type: string, payload: unknown, targetOrigin = '*') {
  // The real-URL preview gets its own origin as the target; the `srcdoc` fallback's origin is opaque ("null"), so '*'
  // is the only possible target there. It only ever gets site code and UI hints, never anything private.
  frame?.contentWindow?.postMessage({ source: SOURCE, v: VERSION, type, payload }, targetOrigin);
}

/** Only these frame permissions: a real page at its own preview origin (PREVIEW-PLAN V2.2). */
const URL_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox';
/** How the page glides between desktop, tablet and phone sizes. Only while the device changes: dragging the chat
 * divider must resize the page at once. */
const DEVICE_TRANSITION = [
  'top',
  'width',
  'height',
  'transform',
  'border-radius',
  'clip-path',
  'box-shadow',
  'opacity',
]
  .map((property) => `${property} 450ms var(--ease-smooth)`)
  .join(', ');
const DEVICE_TRANSITION_MS = 500;
/** Phone and tablet heights when the panel has no height yet (tests, first paint). */
const FALLBACK_HEIGHT = 844;
/** A phone or tablet sits in the panel like a device: centred, a gap around it, and room below for the floating edit
 * toolbar, so the toolbar never covers the page's own tab bar. */
const DEVICE_INSET = { top: 20, bottom: 72, side: 20 } as const;
/** The smallest a phone or tablet gets when the panel is very short. */
const MIN_DEVICE_HEIGHT = 320;
/** A phone's and a tablet's corners, rounded like the real thing. */
const DEVICE_RADIUS: Readonly<Record<PreviewDevice, number>> = {
  desktop: 0,
  tablet: 20,
  mobile: 32,
};

/**
 * CODE-SITE-PLAN C6.1, PREVIEW-PLAN V2: a code site's live preview. With a `previewUrl` (the normal case) the frame
 * is the draft at a real address, rendered exactly like the live site (its address bar is in the top bar); its origin is a
 * separate preview domain, so the site's code can't reach the dashboard. Without one it falls back to the older
 * `srcdoc` runtime (`sandbox="allow-scripts"`, opaque origin). Thumbnails render at desktop width and scale down.
 */
export function CodePreviewFrame({
  preview,
  title,
  mode = 'interactive',
  device = 'desktop',
  path,
  tool = null,
  highlight = null,
  editingSectionIds = EMPTY_IDS,
  reloadToken,
  commands = EMPTY_COMMANDS,
  className,
  toolbarRoom = 0,
  onMessage,
}: CodePreviewFrameProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  /** A box inside the page, moved into this frame's own coordinates (a phone or tablet page may be scaled down). */
  const toFrameRect = (rect: PreviewRect | null): PreviewRect | null => {
    const frame = iframeRef.current;
    const container = containerRef.current;
    if (!rect || !frame || !container) {
      return rect;
    }
    const outer = frame.getBoundingClientRect();
    const box = container.getBoundingClientRect();
    const scale = frame.offsetWidth > 0 ? outer.width / frame.offsetWidth : 1;
    return {
      top: outer.top - box.top + rect.top * scale,
      left: outer.left - box.left + rect.left * scale,
      width: rect.width * scale,
      height: rect.height * scale,
    };
  };
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(0);
  const [timedOut, setTimedOut] = useState(false);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const isThumbnail = mode === 'thumbnail';
  // The transition has to be on in the same render that changes the size, or the size jumps first (set in an effect,
  // it arrived a render late and the switch never animated). So the change is noticed while rendering.
  const [shownDevice, setShownDevice] = useState(device);
  const [deviceChanging, setDeviceChanging] = useState(false);
  if (shownDevice !== device) {
    setShownDevice(device);
    setDeviceChanging(true);
  }
  useEffect(() => {
    if (!deviceChanging) {
      return undefined;
    }
    const timer = setTimeout(() => setDeviceChanging(false), DEVICE_TRANSITION_MS);
    return () => clearTimeout(timer);
  }, [deviceChanging, device]);
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;

  // Set when the real-URL preview never answered: this frame falls back to the in-browser preview.
  const [urlFailed, setUrlFailed] = useState(false);
  const urlRetries = useRef(0);
  const baseUrl = urlFailed ? null : (preview?.previewUrl ?? null);
  const urlMode = baseUrl !== null;

  // A failure is often just the API restarting: keep checking the address quietly and go back to it (and its
  // address bar) once it answers. A no-cors fetch resolves on any response and rejects only when nothing answers.
  // Capped, so an address that answers but never gets ready (an error page) can't make the frame flip back and forth.
  const retryUrl = preview?.previewUrl ?? null;
  useEffect(() => {
    if (!urlFailed || !retryUrl || isThumbnail || urlRetries.current >= URL_RETRY_LIMIT) {
      return undefined;
    }
    let stopped = false;
    const timer = setInterval(() => {
      fetch(retryUrl, { mode: 'no-cors', cache: 'no-store' })
        .then(() => {
          if (!stopped) {
            urlRetries.current += 1;
            setReady(0);
            setUrlFailed(false);
          }
          return undefined;
        })
        .catch(() => undefined);
    }, URL_RETRY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [urlFailed, retryUrl, isThumbnail]);
  const targetOrigin = baseUrl ? new URL(baseUrl).origin : '*';
  const vendorUrl = preview?.vendorUrl;
  const srcDoc = useMemo(
    () => (!urlMode && vendorUrl ? shellDocument(vendorScriptUrl(vendorUrl)) : null),
    [vendorUrl, urlMode],
  );
  // V2.2: the page the frame is on (it navigates itself when links are followed), and the address it loads.
  // EDIT-MODE-FLICKER fix 1: a new version no longer changes the address (that reloaded the whole page on every save):
  // the agent swaps it in place (`preview:refresh`, below). The address changes only for a new preview origin or a
  // retry, and then carries the scroll position (`_y`, fix 4) so the page lands where the owner was.
  const framePathRef = useRef(path ?? '/');
  const contentVersion = preview?.contentVersion ?? 0;
  const loadedVersion = useRef(contentVersion);
  const scrollTop = useRef(0);
  const src = useMemo(() => {
    if (!baseUrl) {
      return null;
    }
    loadedVersion.current = contentVersion;
    const scroll = scrollTop.current > 0 ? `&_y=${scrollTop.current}` : '';
    return `${baseUrl.replace(/\/+$/, '')}${framePathRef.current}?_v=${contentVersion}&_a=${attempt}${scroll}`;
    // A new `contentVersion` alone must not reload the frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [baseUrl, attempt]);

  useEffect(() => {
    if (urlMode && ready > 0 && contentVersion > loadedVersion.current) {
      loadedVersion.current = contentVersion;
      send(iframeRef.current, 'preview:refresh', { contentVersion }, targetOrigin);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentVersion, ready, urlMode]);
  const lastReselect = useRef<{ command: PreviewCommand; at: number } | null>(null);
  const post = (type: string, payload: unknown) =>
    send(iframeRef.current, type, payload, targetOrigin);

  useEffect(() => {
    const element = containerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') {
      return undefined;
    }
    const observer = new ResizeObserver(([entry]) => {
      if (entry) {
        setWidth(entry.contentRect.width);
        setHeight(entry.contentRect.height);
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const onWindowMessage = (event: MessageEvent) => {
      if (!iframeRef.current || event.source !== iframeRef.current.contentWindow) {
        return;
      }
      const data = event.data as { source?: unknown; v?: unknown; type?: unknown } | null;
      if (data?.source !== SOURCE || data.v !== VERSION || typeof data.type !== 'string') {
        return;
      }
      const message = data as CodePreviewMessage;
      if (message.type === 'preview:ready') {
        setReady((count) => count + 1);
        setTimedOut(false);
      } else if (message.type === 'preview:page-changed') {
        framePathRef.current = message.payload.path;
        scrollTop.current = 0;
      } else if (message.type === 'preview:scroll') {
        scrollTop.current = message.payload.top;
      } else if (message.type === 'preview:rendered') {
        loadedVersion.current = Math.max(loadedVersion.current, message.payload.contentVersion);
      }
      if (
        message.type === 'preview:element-selected' ||
        message.type === 'preview:selection-rect'
      ) {
        message.payload.rect = toFrameRect(message.payload.rect);
      }
      onMessageRef.current?.(message);
    };
    window.addEventListener('message', onWindowMessage);
    return () => window.removeEventListener('message', onWindowMessage);
  }, []);

  useEffect(() => {
    if (ready > 0 && preview && !urlMode) {
      post('preview:load-site', {
        js: preview.js,
        css: preview.css,
        fontsUrl: preview.fontsUrl,
        manifest: preview.manifest,
        contentVersion: preview.contentVersion,
        path,
      });
    }
    // `path` is sent separately below; reloading the whole site for a page switch would reset scroll twice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, preview]);

  useEffect(() => {
    if (ready > 0 && path && path !== framePathRef.current) {
      post('preview:navigate', { path });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, path]);

  useEffect(() => {
    if (ready > 0) {
      post('preview:set-tool', { tool });
    }
    // `post` only closes over the frame's origin, which a reload keeps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, tool]);

  const editingKey = editingSectionIds.join(',');
  useEffect(() => {
    if (ready > 0) {
      post('preview:editing', { sectionIds: editingSectionIds });
    }
    // Keyed by the ids' contents, not the array's identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, editingKey]);

  useEffect(() => {
    if (ready > 0 && highlight) {
      post('preview:highlight', {
        sectionIds: highlight.sectionIds,
        scroll: highlight.scroll,
      });
    }
    // Re-sent whenever `nonce` changes, even for the same section ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, highlight?.nonce]);

  const sentNonce = useRef(0);
  useEffect(() => {
    if (ready === 0) {
      return;
    }
    for (const command of commands) {
      if (command.nonce > sentNonce.current) {
        sentNonce.current = command.nonce;
        post(command.type, command.payload);
        if (command.type === 'preview:select-after-render') {
          lastReselect.current = { command, at: Date.now() };
        }
      }
    }
    // `post` only closes over the frame's origin, which a reload keeps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, commands]);

  // V2.2: a saved change reloads the page, so "select this after the re-render" goes to the new page once it's up.
  useEffect(() => {
    const pending = lastReselect.current;
    if (urlMode && ready > 0 && pending && Date.now() - pending.at < 15_000) {
      post(pending.command.type, pending.command.payload);
      lastReselect.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  useEffect(() => {
    if (ready > 0 || (!srcDoc && !src)) {
      return undefined;
    }
    let grace: ReturnType<typeof setTimeout> | undefined;
    const timer = setTimeout(
      () => {
        if (urlMode && inBrowserPreviewWorks()) {
          // The preview address didn't load (DNS, TLS or the host is down): show the site the older way instead of
          // an error, and report it so it gets fixed.
          console.warn(`Preview address didn't load, falling back: ${baseUrl ?? ''}`);
          setReady(0);
          setUrlFailed(true);
          return;
        }
        if (urlMode) {
          // No fallback here (production): the real address is the only preview, so give it longer before saying so.
          grace = setTimeout(
            () => setTimedOut(true),
            URL_ONLY_READY_TIMEOUT_MS - URL_READY_TIMEOUT_MS,
          );
          return;
        }
        setTimedOut(true);
      },
      urlMode ? URL_READY_TIMEOUT_MS : READY_TIMEOUT_MS,
    );
    return () => {
      clearTimeout(timer);
      clearTimeout(grace);
    };
  }, [ready, srcDoc, src, attempt, urlMode, baseUrl]);

  // A page outside the preview asked for a full reload (`reloadPreview`).
  useEffect(() => {
    const onReload = () => {
      setReady(0);
      setAttempt((value) => value + 1);
    };
    window.addEventListener(PREVIEW_RELOAD_EVENT, onReload);
    return () => window.removeEventListener(PREVIEW_RELOAD_EVENT, onReload);
  }, []);

  const skipReload = useRef(true);
  useEffect(() => {
    if (reloadToken === undefined) {
      return;
    }
    if (skipReload.current) {
      skipReload.current = false;
      return;
    }
    setReady(0);
    setAttempt((value) => value + 1);
  }, [reloadToken]);

  if (timedOut) {
    return (
      <div className={cn('flex items-center justify-center p-4', className)}>
        <InlineError
          title="The preview didn't load"
          message="Check your connection and try again."
          onRetry={() => {
            setTimedOut(false);
            setReady(0);
            setAttempt((value) => value + 1);
          }}
        />
      </div>
    );
  }

  const deviceWidth = PREVIEW_DEVICE_WIDTHS[device];
  const fixedWidth = !isThumbnail && device !== 'desktop';
  // A phone or tablet shows the page at the device's real width, 1:1, so text and layout look as they will on it.
  // It's only scaled down when the panel is narrower than the device. Its height is the device's, or the panel's
  // when that's shorter (the page scrolls inside), never shrunk to fit the whole screen in.
  const screen = device === 'desktop' ? null : PREVIEW_DEVICE_SIZES[device];
  const available = Math.max(0, height);
  const roomWidth = Math.max(0, width - DEVICE_INSET.side * 2);
  const roomHeight = Math.max(
    MIN_DEVICE_HEIGHT,
    available - DEVICE_INSET.top - DEVICE_INSET.bottom,
  );
  const scale = isThumbnail
    ? width > 0
      ? width / deviceWidth
      : 1
    : fixedWidth && width > 0 && roomWidth < deviceWidth
      ? Math.max(roomWidth, 1) / deviceWidth
      : 1;
  const deviceHeight = screen
    ? available > 0
      ? Math.min(screen.height, roomHeight / scale)
      : screen.height
    : FALLBACK_HEIGHT;
  // Once the panel is measured, every size is in pixels around the same center, so a device change can glide
  // between them (px to px animates; 100% to px would jump).
  const measured = !isThumbnail && width > 0 && available > 0;
  const iframeStyle: CSSProperties = isThumbnail
    ? {
        width: deviceWidth,
        height: THUMBNAIL_PAGE_HEIGHT,
        transform: `scale(${scale})`,
        transformOrigin: 'top left',
      }
    : measured
      ? {
          position: 'absolute',
          top: fixedWidth ? DEVICE_INSET.top : 0,
          left: '50%',
          width: fixedWidth ? deviceWidth : width,
          height: fixedWidth ? deviceHeight : Math.max(0, available - toolbarRoom),
          transform: `translateX(-50%) scale(${scale})`,
          transformOrigin: 'top center',
          transition: deviceChanging ? DEVICE_TRANSITION : undefined,
        }
      : fixedWidth
        ? {
            // Absolutely placed, so a 768px tablet can't widen the panel (and push the chat off-screen).
            position: 'absolute',
            top: DEVICE_INSET.top,
            left: '50%',
            width: deviceWidth,
            height: deviceHeight,
            transform: `translateX(-50%) scale(${scale})`,
            transformOrigin: 'top center',
          }
        : urlMode
          ? // Fills its box whatever the parents' heights resolve to (never the 150px iframe default).
            {
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: toolbarRoom ? `calc(100% - ${toolbarRoom}px)` : '100%',
            }
          : { width: '100%', height: '100%' };

  const radius = fixedWidth ? DEVICE_RADIUS[device] : 0;
  // Always an inset (0px on desktop) once measured, so the corners round in and out with the switch.
  const frameStyle: CSSProperties =
    radius || (measured && !isThumbnail)
      ? { ...iframeStyle, borderRadius: radius, clipPath: `inset(0 round ${radius}px)` }
      : iframeStyle;

  return (
    <div
      ref={containerRef}
      className={cn(
        'relative overflow-hidden',
        urlMode && !isThumbnail && 'flex flex-col',
        isThumbnail && 'aspect-[4/3] bg-muted',
        className,
      )}
      data-preview-frame={mode}
      inert={isThumbnail || undefined}
    >
      <div
        className={cn(
          !isThumbnail && 'relative flex min-h-0 min-w-0 flex-1 justify-center overflow-hidden',
          !isThumbnail && !urlMode && 'h-full',
        )}
      >
        {(fixedWidth || (measured && !isThumbnail)) && (
          // The device's body: a hairline edge and a soft lift around the page, no backing colour of its own (a white
          // backing showed as a thin white arc at the rounded corners). The page is clipped to the corners with
          // clip-path, which (unlike border-radius) also holds a blurred tab bar inside them. Kept on desktop (faded
          // out) so it grows into the full page.
          <div
            aria-hidden
            className="pointer-events-none shadow-elevated ring-1 ring-separator"
            style={{ ...iframeStyle, borderRadius: radius, opacity: fixedWidth ? 1 : 0 }}
          />
        )}
        {src ? (
          <iframe
            key={attempt}
            ref={iframeRef}
            src={src}
            title={title}
            // The draft at its own preview origin (a different site from the dashboard): it behaves as it will live.
            sandbox={URL_SANDBOX}
            tabIndex={isThumbnail ? -1 : undefined}
            aria-hidden={isThumbnail || undefined}
            className="block border-0 bg-white"
            style={frameStyle}
          />
        ) : (
          srcDoc && (
            <iframe
              key={attempt}
              ref={iframeRef}
              srcDoc={srcDoc}
              title={title}
              // Site code runs here: scripts only, opaque origin (no allow-same-origin), no navigation or popups.
              sandbox="allow-scripts"
              tabIndex={isThumbnail ? -1 : undefined}
              aria-hidden={isThumbnail || undefined}
              className="block border-0 bg-white"
              style={frameStyle}
            />
          )
        )}
      </div>
    </div>
  );
}
