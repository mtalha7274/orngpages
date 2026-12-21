/** What the stand-in wraps: a plain function, since an arrow one can't be constructed (`new supabase.X()`). */
function target() {}

/**
 * EXTERNAL-BACKEND-PLAN EB3.2: what `@supabase/supabase-js` is while a page is rendered on the server. There is no
 * network and no session there, so every call on the client gives the client back and nothing ever answers: a page
 * renders its first state (signed out, loading), and the browser takes over from there. A render waits for nothing.
 */
function silent(): unknown {
  const proxy: unknown = new Proxy(target, {
    apply: () => proxy,
    construct: () => proxy as object,
    get: (_, key) => {
      // Awaited or `.then(…)`ed: never settles, so nothing after it runs on the server.
      if (key === 'then' || key === 'catch' || key === 'finally') return () => proxy;
      if (key === Symbol.toPrimitive) return () => '';
      if (key === Symbol.iterator) return () => [][Symbol.iterator]();
      // React asks every value in the markup what it is; a stand-in is nothing it knows.
      if (typeof key === 'symbol' || key === '$$typeof' || key === 'toJSON') return undefined;
      return proxy;
    },
  });
  return proxy;
}

/** The module: `createClient` and whatever else the code names. */
export const supabaseStandIn: Record<string, unknown> = {
  __esModule: true,
  createClient: () => silent(),
};
