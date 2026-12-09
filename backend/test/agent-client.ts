import type { UIMessageChunk } from 'ai';
import request from 'supertest';
import { uuidv7 } from 'uuidv7';
import type { AgentSession, MessagesPage, SubmitMessageResponse } from '@repo/shared/agent';

type Server = Parameters<typeof request>[0];

/** Drives the agent harness over HTTP the way the dashboard does (AGENT-PLAN §6), for integration tests. */
export class AgentClient {
  constructor(
    private readonly server: Server,
    private readonly token: string,
    readonly projectId: string,
  ) {}

  private url(path: string): string {
    return `/api/v1/projects/${this.projectId}${path}`;
  }

  private auth(req: request.Test): request.Test {
    return req.set('Authorization', `Bearer ${this.token}`);
  }

  async createSession(): Promise<AgentSession> {
    const res = await this.auth(request(this.server).post(this.url('/sessions')))
      .send({})
      .expect(201);
    return res.body as AgentSession;
  }

  async submit(
    sessionId: string,
    text: string,
    extra: { optionId?: string; sectionRefs?: { sectionId: string; label: string }[] } = {},
  ): Promise<SubmitMessageResponse> {
    const res = await this.auth(
      request(this.server).post(this.url(`/sessions/${sessionId}/messages`)),
    )
      .send({
        message: {
          id: uuidv7(),
          text,
          sectionRefs: extra.sectionRefs ?? [],
          attachmentAssetIds: [],
          optionId: extra.optionId ?? null,
        },
        idempotencyKey: uuidv7(),
        clientTimezone: 'UTC',
      })
      .expect(202);
    return res.body as SubmitMessageResponse;
  }

  /** Reads a run's whole stream (until `[DONE]`) and returns its UI chunks, in order. */
  async readStream(sessionId: string, runId?: string): Promise<UIMessageChunk[]> {
    const res = await this.auth(
      request(this.server).get(
        this.url(`/sessions/${sessionId}/stream${runId ? `?runId=${runId}` : ''}`),
      ),
    )
      .buffer(true)
      .parse((response, callback) => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          body += chunk;
        });
        response.on('end', () => callback(null, body));
      });
    if (res.status === 204) {
      return [];
    }
    return parseUiStream(res.body as string);
  }

  async messages(sessionId: string): Promise<MessagesPage> {
    const res = await this.auth(
      request(this.server).get(this.url(`/sessions/${sessionId}/messages`)),
    ).expect(200);
    return res.body as MessagesPage;
  }

  async approve(
    runId: string,
    toolCallId: string,
    approved: boolean,
  ): Promise<SubmitMessageResponse> {
    const res = await this.auth(request(this.server).post(this.url(`/runs/${runId}/approvals`)))
      .send({ toolCallId, approved })
      .expect(202);
    return res.body as SubmitMessageResponse;
  }

  async compact(sessionId: string): Promise<void> {
    await this.auth(request(this.server).post(this.url(`/sessions/${sessionId}/compact`))).expect(
      202,
    );
  }

  async abort(runId: string): Promise<void> {
    await this.auth(request(this.server).post(this.url(`/runs/${runId}/abort`))).expect(200);
  }
}

export function parseUiStream(text: string): UIMessageChunk[] {
  return text
    .split('\n\n')
    .map((block) =>
      block
        .split('\n')
        .find((line) => line.startsWith('data: '))
        ?.slice(6),
    )
    .filter((data): data is string => Boolean(data) && data !== '[DONE]')
    .map((data) => JSON.parse(data) as UIMessageChunk);
}

export function toolNames(chunks: UIMessageChunk[]): string[] {
  return chunks.flatMap((chunk) => (chunk.type === 'tool-input-available' ? [chunk.toolName] : []));
}

export function dataParts<T = unknown>(chunks: UIMessageChunk[], type: string): T[] {
  return chunks.flatMap((chunk) =>
    chunk.type === type ? [(chunk as unknown as { data: T }).data] : [],
  );
}

export async function waitFor(
  check: () => Promise<boolean> | boolean,
  timeoutMs = 5_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop -- polling by design
    if (await check()) {
      return;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('waitFor: timed out');
}
