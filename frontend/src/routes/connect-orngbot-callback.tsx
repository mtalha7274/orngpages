import { ASSISTANT_PRODUCT_NAME } from '@repo/shared';
import type { ChatbotConnectFinish } from '@repo/shared/assistant';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { refreshCapabilities } from '@/features/capabilities/api';
import { integrationPath } from '@/features/integrations/paths';
import { finishChatbotConnect } from '@/features/chatbot/api';
import { isApiError } from '@/lib/api/errors';
import { toast } from '@/lib/toast';

/** What OrngBot sent, read once and then taken out of the address bar (the code never lands in History). */
function takeParams(): ChatbotConnectFinish | null {
  const params = new URLSearchParams(window.location.search);
  window.history.replaceState(window.history.state, '', window.location.pathname);
  const state = params.get('state');
  if (!state) return null;
  return {
    state: state.slice(0, 200),
    code: params.get('code')?.slice(0, 200) || undefined,
    error: params.get('error')?.slice(0, 100) || undefined,
    // ORNGBOT-CONNECT-PLAN OC2.12: the server checks it's OrngBot's (RFC 9207).
    iss: params.get('iss')?.slice(0, 500) || undefined,
  };
}

/** Read once per page load (React may run initialisers twice in development; the address bar is already clean then). */
let taken: ChatbotConnectFinish | null | undefined;
function takeParamsOnce(): ChatbotConnectFinish | null {
  if (taken === undefined) taken = takeParams();
  return taken;
}

/**
 * ORNGBOT-CONNECT-PLAN OC2.2: where OrngBot sends the browser back after the owner approved or declined. Our sign-in is
 * a bearer token, so this page (not the API) receives the answer and posts it, then opens the project's Chatbot.
 */
export function Component() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [params] = useState(takeParamsOnce);
  const [error, setError] = useState<string | null>(() =>
    params
      ? null
      : `Nothing came back from ${ASSISTANT_PRODUCT_NAME}. Connect again from your project’s Chatbot.`,
  );
  const started = useRef(false);

  useEffect(() => {
    if (started.current || !params) return;
    started.current = true;
    const run = async () => {
      try {
        const result = await finishChatbotConnect(params);
        refreshCapabilities(queryClient, result.projectId);
        toast(
          result.connected
            ? `${ASSISTANT_PRODUCT_NAME} is connected`
            : `${ASSISTANT_PRODUCT_NAME} wasn’t connected`,
        );
        await navigate(integrationPath(result.projectId, 'chatbot'), { replace: true });
      } catch (caught) {
        setError(
          isApiError(caught)
            ? caught.message
            : `${ASSISTANT_PRODUCT_NAME} couldn’t be connected. Try again.`,
        );
      }
    };
    void run();
  }, [navigate, params, queryClient]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4">
      <div className="w-full max-w-sm animate-rise space-y-4 text-center motion-reduce:animate-none">
        {error ? (
          <>
            <p className="text-sm text-muted-foreground">{error}</p>
            <Button asChild variant="outline">
              <Link to="/projects">Back to your projects</Link>
            </Button>
          </>
        ) : (
          <p className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
            <Loader2 aria-hidden className="size-4 animate-spin" /> Connecting{' '}
            {ASSISTANT_PRODUCT_NAME}
          </p>
        )}
      </div>
    </main>
  );
}
