import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from 'react';

const SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface Turnstile {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action?: string;
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
      appearance?: 'always' | 'execute' | 'interaction-only';
    },
  ) => string;
  reset: (widgetId: string) => void;
  remove: (widgetId: string) => void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let scriptLoad: Promise<Turnstile> | null = null;

function loadTurnstile(): Promise<Turnstile> {
  scriptLoad ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.addEventListener('load', () => {
      if (window.turnstile) {
        resolve(window.turnstile);
      } else {
        reject(new Error('turnstile'));
      }
    });
    script.addEventListener('error', () => {
      scriptLoad = null;
      reject(new Error('turnstile'));
    });
    document.head.append(script);
  });
  return scriptLoad;
}

export interface TurnstileHandle {
  /** A token works once: get a fresh one after a failed submit. */
  reset: () => void;
}

/** SIGNUP-ABUSE-PLAN S5.3: Cloudflare Turnstile (managed mode). Calls `onToken` with a token, or null when it expires
 * or fails. Usually invisible; shows a checkbox only when Cloudflare wants one. */
export const TurnstileWidget = forwardRef<
  TurnstileHandle,
  { siteKey: string; action: string; onToken: (token: string | null) => void }
>(function TurnstileWidget({ siteKey, action, onToken }, ref) {
  const container = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const tokenCallback = useRef(onToken);
  useLayoutEffect(() => {
    tokenCallback.current = onToken;
  });

  useImperativeHandle(ref, () => ({
    reset: () => {
      if (widgetId.current && window.turnstile) {
        tokenCallback.current(null);
        window.turnstile.reset(widgetId.current);
      }
    },
  }));

  useEffect(() => {
    let cancelled = false;
    const render = async () => {
      const turnstile = await loadTurnstile();
      if (cancelled || !container.current) {
        return;
      }
      widgetId.current = turnstile.render(container.current, {
        sitekey: siteKey,
        action,
        appearance: 'interaction-only',
        callback: (token) => tokenCallback.current(token),
        'expired-callback': () => tokenCallback.current(null),
        'error-callback': () => tokenCallback.current(null),
      });
    };
    render().catch(() => tokenCallback.current(null));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) {
        window.turnstile.remove(widgetId.current);
      }
      widgetId.current = null;
    };
  }, [siteKey, action]);

  return <div ref={container} className="flex justify-center" />;
});
