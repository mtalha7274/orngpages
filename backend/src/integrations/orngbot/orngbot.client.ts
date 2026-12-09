import {
  type AssistantConversation,
  type AssistantConversationSummary,
  type AssistantLead,
  type AssistantSource,
  type AssistantSourceList,
  type CreatePublicBot,
  type CreateSource,
  type PublicBot,
  type PublicKey,
  type PutExternalSource,
  type UpdateAssistantSettings,
  type CreateSavedAnswer,
} from '@repo/shared/assistant';

/** A non-2xx answer from OrngBot's public API, with its `error.code`. */
export class OrngBotApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const TIMEOUT_MS = 30_000;
const botPath = (botId: string) => `/bots/${encodeURIComponent(botId)}`;

/**
 * ORNGBOT-APP-PLAN section 7: OrngPages calls OrngBot only through its public API, over HTTP, like any other platform
 * (`API_INTERNAL_URL`). Nothing here may import `backend/src/assistant` (the lint rule in `backend/.oxlintrc.json`).
 */
export class OrngBotClient {
  constructor(
    private readonly baseUrl: string,
    private readonly secret: string,
  ) {}

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<T> {
    const headers: Record<string, string> = { Authorization: `Bearer ${this.secret}` };
    const init: RequestInit = { method, headers, signal: AbortSignal.timeout(TIMEOUT_MS) };
    if (body instanceof FormData) {
      init.body = body;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await fetch(`${this.baseUrl}/api/v1/public${path}`, init);
    if (res.status === 204) return undefined as T;
    const json = (await res.json().catch(() => null)) as
      (T & { error?: { code?: string; message?: string } }) | null;
    if (!res.ok) {
      throw new OrngBotApiError(
        res.status,
        json?.error?.code ?? `http_${res.status}`,
        json?.error?.message ?? `OrngBot answered ${res.status}.`,
      );
    }
    return json as T;
  }

  /** BA15.2: the key itself: its id, scopes, and the bots it's limited to. */
  key(): Promise<PublicKey> {
    return this.request('GET', '/key');
  }

  async bots(): Promise<PublicBot[]> {
    return (await this.request<{ items: PublicBot[] }>('GET', '/bots')).items;
  }

  bot(botId: string): Promise<PublicBot> {
    return this.request('GET', `/bots/${encodeURIComponent(botId)}`);
  }

  createBot(input: CreatePublicBot): Promise<PublicBot> {
    return this.request('POST', '/bots', input);
  }

  async sources(botId: string): Promise<AssistantSource[]> {
    return (await this.sourceList(botId)).items;
  }

  /** CLONE-IMPORT-PLAN MB1.3: the sources with the bot's memory used against its limit (absent from an older OrngBot). */
  sourceList(botId: string): Promise<AssistantSourceList> {
    return this.request('GET', `${botPath(botId)}/sources`);
  }

  putExternal(
    botId: string,
    externalId: string,
    input: PutExternalSource,
  ): Promise<AssistantSource> {
    return this.request(
      'PUT',
      `${botPath(botId)}/sources/external/${encodeURIComponent(externalId)}`,
      input,
    );
  }

  updateBot(botId: string, patch: UpdateAssistantSettings): Promise<PublicBot> {
    return this.request('PATCH', botPath(botId), patch);
  }

  /** ORNGBOT-FEATURES-PLAN BF7.4. */
  saveAnswer(botId: string, input: CreateSavedAnswer): Promise<AssistantSource> {
    return this.request('POST', `${botPath(botId)}/saved-answers`, input);
  }

  addSource(botId: string, input: CreateSource): Promise<AssistantSource> {
    return this.request('POST', `${botPath(botId)}/sources`, input);
  }

  addFile(
    botId: string,
    file: { name: string; type: string; bytes: Buffer },
  ): Promise<AssistantSource> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
    return this.request('POST', `${botPath(botId)}/sources/files`, form);
  }

  setLogo(botId: string, file: { name: string; type: string; bytes: Buffer }): Promise<PublicBot> {
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(file.bytes)], { type: file.type }), file.name);
    return this.request('POST', `${botPath(botId)}/logo`, form);
  }

  removeLogo(botId: string): Promise<PublicBot> {
    return this.request('DELETE', `${botPath(botId)}/logo`);
  }

  removeSource(botId: string, sourceId: string): Promise<void> {
    return this.request('DELETE', `${botPath(botId)}/sources/${encodeURIComponent(sourceId)}`);
  }

  conversations(
    botId: string,
    cursor?: string,
  ): Promise<{ items: AssistantConversationSummary[]; nextCursor: string | null }> {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request('GET', `${botPath(botId)}/conversations${query}`);
  }

  conversation(botId: string, conversationId: string): Promise<AssistantConversation> {
    return this.request(
      'GET',
      `${botPath(botId)}/conversations/${encodeURIComponent(conversationId)}`,
    );
  }

  async leads(botId: string, since?: string): Promise<AssistantLead[]> {
    const query = since ? `?since=${encodeURIComponent(since)}` : '';
    return (
      await this.request<{ items: AssistantLead[] }>('GET', `${botPath(botId)}/leads${query}`)
    ).items;
  }

  removeExternal(botId: string, externalId: string): Promise<void> {
    return this.request(
      'DELETE',
      `${botPath(botId)}/sources/external/${encodeURIComponent(externalId)}`,
    );
  }
}
