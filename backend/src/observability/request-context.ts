import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  requestId?: string;
  userId?: string;
  projectId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

/** B14.2.2: every log line inside `fn`'s async call tree can be tagged with `context` via `getContext()`
 * (wired into pino's `mixin` option in `logger.module.ts`), without threading it through every function
 * signature by hand. */
export function runWithContext<T>(context: RequestContext, fn: () => T): T {
  return storage.run(context, fn);
}

export function getContext(): RequestContext {
  return storage.getStore() ?? {};
}

/** Adds to the *current* request's context — used by `JwtAuthGuard`/`ProjectAccessGuard` once they know
 * `userId`/`projectId`, which isn't yet available when the context is first opened in middleware. A no-op
 * outside a `runWithContext` call (e.g. in a unit test that constructs a guard directly). */
export function updateContext(patch: Partial<RequestContext>): void {
  const store = storage.getStore();
  if (store) {
    Object.assign(store, patch);
  }
}
