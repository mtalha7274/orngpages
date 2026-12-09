/** MCP-SERVER-PLAN MC11.7: how long a tool waits for work that finishes on its own (a publish, an app test). */
export const MCP_WAITS = Symbol('MCP_WAITS');

export interface McpWaits {
  /** `publish_project` waits up to this for LIVE or FAILED (as our agent's `publish_site`). */
  publishMs: number;
  /** MF6.5: `test_app` waits up to this for the browsers, then answers with a `testId` to poll. */
  testMs: number;
  pollMs: number;
}

export const DEFAULT_MCP_WAITS: McpWaits = {
  publishMs: 20_000,
  testMs: 25_000,
  pollMs: 500,
};

/** Polls `read` until `done` says so or `ms` runs out; the last value either way. */
export async function pollUntil<T>(
  read: () => Promise<T>,
  done: (value: T) => boolean,
  ms: number,
  pollMs: number,
): Promise<T> {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    // oxlint-disable-next-line no-await-in-loop -- each poll waits on the previous one
    await new Promise((resolve) => setTimeout(resolve, pollMs));
    // oxlint-disable-next-line no-await-in-loop -- sequential by nature
    value = await read();
  }
  return value;
}
