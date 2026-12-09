/** BUILDER-ENHANCEMENTS EN12: the host one kind of call (a lane's model) is pinned to, by model id. */
export interface HostPin {
  get(modelId: string): string | undefined;
  set(modelId: string, host: string): void;
  clear(modelId: string): void;
}

/**
 * BUILDER-ENHANCEMENTS EN12: one run's hosts. A provider that routes between hosts (OpenRouter) sends a run's calls back
 * to the host that answered its last one, where the prompt cache holds the run's prefix; an uncached call costs about
 * five times a cached one. One instance per run, scoped per purpose (`build`, `chat`, `review`…), so a chat-lane call
 * never decides where the build lane goes: their prompts share no prefix.
 */
export class HostPins {
  private readonly hosts = new Map<string, string>();

  scoped(scope: string): HostPin {
    const key = (modelId: string) => `${scope}\n${modelId}`;
    return {
      get: (modelId) => this.hosts.get(key(modelId)),
      set: (modelId, host) => {
        this.hosts.set(key(modelId), host);
      },
      clear: (modelId) => {
        this.hosts.delete(key(modelId));
      },
    };
  }
}
