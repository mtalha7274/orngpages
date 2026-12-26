import type { AgentUIMessage } from '@repo/shared/agent';
import type { ChatTransport, UIMessageChunk } from 'ai';
import { useAuthStore } from '@/features/auth/auth-store';
import { refreshAccessToken } from '@/lib/api/http';
import { env } from '@/lib/env';

const MAX_RECONNECTS = 6;
const RECONNECT_BASE_MS = 500;
/** A connection that lasted this long was a good one: the next drop starts counting from one again. */
const SETTLED_CONNECTION_MS = 10_000;

/** The server's refusal of a reconnect. Only a busy or failing server is worth asking again. */
class StreamRefused extends Error {
  readonly retryable: boolean;

  constructor(status: number) {
    super(`Couldn't reach the AI (${status}).`);
    this.retryable = status === 408 || status === 429 || status >= 500;
  }
}

function streamUrl(projectId: string, sessionId: string, runId: string | null): string {
  const path = `/projects/${encodeURIComponent(projectId)}/sessions/${encodeURIComponent(sessionId)}/stream`;
  const url = new URL(`${env.VITE_API_BASE_URL}${path}`, window.location.origin);
  if (runId) {
    url.searchParams.set('runId', runId);
  }
  return url.toString();
}

async function openStream(
  url: string,
  lastEventId: string | null,
  signal: AbortSignal | undefined,
  retriedAuth = false,
): Promise<Response> {
  const token = useAuthStore.getState().accessToken;
  const response = await fetch(url, {
    credentials: 'include',
    signal,
    headers: {
      Accept: 'text/event-stream',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(lastEventId ? { 'Last-Event-ID': lastEventId } : {}),
    },
  });
  if (response.status === 401 && !retriedAuth && (await refreshAccessToken())) {
    return openStream(url, lastEventId, signal, true);
  }
  return response;
}

interface SseEvent {
  id: string | null;
  data: string;
}

/** Splits an SSE byte stream into events. Comments (`: ping`) are skipped. */
async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<SseEvent> {
  const reader = body
    .pipeThrough(new TextDecoderStream() as unknown as ReadableWritablePair<string, Uint8Array>)
    .getReader();
  let buffer = '';
  try {
    while (true) {
      // eslint-disable-next-line no-await-in-loop -- reading a stream is sequential by nature
      const { value, done } = await reader.read();
      if (done) {
        return;
      }
      buffer += value;
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const block = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');
        let id: string | null = null;
        const data: string[] = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('id: ')) {
            id = line.slice(4);
          } else if (line.startsWith('data: ')) {
            data.push(line.slice(6));
          }
        }
        if (data.length > 0) {
          yield { id, data: data.join('\n') };
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/**
 * The run stream for one chat (AGENT-PLAN A8.1.1), as the AI SDK's `ChatTransport`. Messages are submitted over
 * plain REST (`useAgentChat` needs the queued/steered answer first), so only `reconnectToStream` streams. It
 * follows the chat's live run and, if the connection drops mid-run, reconnects by itself with `Last-Event-ID`
 * so the reply continues exactly where it stopped: no gap, no duplicate text.
 */
export class AgentChatTransport implements ChatTransport<AgentUIMessage> {
  /** Set just before `resumeStream()` so the stream follows the run that submit just created. */
  private pendingRunId: string | null = null;
  /** The run the latest stream followed (`x-orngpages-run-id`), for Stop. */
  currentRunId: string | null = null;

  constructor(
    private readonly projectId: string,
    private readonly sessionId: string,
  ) {}

  followRun(runId: string | null): void {
    this.pendingRunId = runId;
  }

  sendMessages(): Promise<ReadableStream<UIMessageChunk>> {
    return Promise.reject(
      new Error('AgentChatTransport: submit over REST, then call resumeStream()'),
    );
  }

  async reconnectToStream(options: {
    abortSignal?: AbortSignal;
  }): Promise<ReadableStream<UIMessageChunk> | null> {
    const runId = this.pendingRunId;
    this.pendingRunId = null;
    const signal = options.abortSignal;
    const first = await openStream(streamUrl(this.projectId, this.sessionId, runId), null, signal);
    if (!first.ok) {
      throw new StreamRefused(first.status);
    }
    if (first.status === 204 || !first.body) {
      return null;
    }
    const followedRunId = first.headers.get('x-orngpages-run-id') ?? runId;
    this.currentRunId = followedRunId;
    const url = streamUrl(this.projectId, this.sessionId, followedRunId);

    let lastEventId: string | null = null;
    let response: Response | null = first;
    let openedAt: number | null = Date.now();
    return new ReadableStream<UIMessageChunk>({
      pull: async (controller) => {
        let attempts = 0;
        while (true) {
          try {
            if (!response) {
              // eslint-disable-next-line no-await-in-loop -- one reconnect at a time
              response = await openStream(url, lastEventId, signal);
              openedAt = Date.now();
              if (!response.ok) {
                throw new StreamRefused(response.status);
              }
              if (response.status === 204 || !response.body) {
                controller.close();
                return;
              }
            }
            // eslint-disable-next-line no-await-in-loop
            for await (const event of readSse(response.body!)) {
              if (event.id) {
                lastEventId = event.id;
              }
              if (event.data === '[DONE]') {
                controller.close();
                return;
              }
              controller.enqueue(JSON.parse(event.data) as UIMessageChunk);
              attempts = 0;
            }
            // The server closed without `[DONE]` (deploy, proxy timeout): pick up where we left off, after the same
            // wait as a dropped connection. With no wait, a server that keeps closing got a request every few ms.
            throw new Error('The connection to the AI closed early.');
          } catch (error) {
            if (signal?.aborted) {
              controller.close();
              return;
            }
            response = null;
            const settled = openedAt !== null && Date.now() - openedAt >= SETTLED_CONNECTION_MS;
            attempts = settled ? 1 : attempts + 1;
            openedAt = null;
            if (attempts > MAX_RECONNECTS || (error instanceof StreamRefused && !error.retryable)) {
              controller.error(error);
              return;
            }
            // eslint-disable-next-line no-await-in-loop -- backoff between reconnects
            await new Promise((resolve) =>
              setTimeout(resolve, RECONNECT_BASE_MS * 2 ** (attempts - 1)),
            );
          }
        }
      },
    });
  }
}
