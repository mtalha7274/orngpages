// oxlint-disable unicorn/consistent-function-scoping -- one script in one page: nothing outside to move to
/*
 * The bridge between a card and the AI app that shows it: MCP Apps (io.modelcontextprotocol/ui, 2026-01-26), JSON-RPC
 * over postMessage. Runs in the app's sandbox, inlined in the card's page (`cards/index.ts`): no outside requests, no
 * tokens. Everything shown is written as text, never as HTML: names come from the owner's project.
 */
// oxlint-disable-next-line no-unused-vars -- the card's own script, after this one, uses it
const host = (() => {
  const WAIT_MS = 30_000;
  const waiting = new Map();
  let lastId = 0;
  let can = {};
  const heard = { input: () => {}, result: () => {} };

  // The app's own origin isn't known to a card; nothing sent here is private.
  const post = (message) => window.parent.postMessage({ jsonrpc: '2.0', ...message }, '*');

  const ask = (method, params) =>
    new Promise((resolve, reject) => {
      const id = ++lastId;
      const timer = setTimeout(() => {
        waiting.delete(id);
        reject(new Error('No answer'));
      }, WAIT_MS);
      waiting.set(id, { resolve, reject, timer });
      post({ id, method, params });
    });

  const dress = (context) => {
    if (!context) return;
    const root = document.documentElement;
    if (context.theme) root.dataset.theme = context.theme;
    for (const [name, value] of Object.entries(context.styles?.variables ?? {})) {
      if (name.startsWith('--') && typeof value === 'string') root.style.setProperty(name, value);
    }
  };

  window.addEventListener('message', ({ source, data }) => {
    if (source !== window.parent || !data || data.jsonrpc !== '2.0') return;
    if (data.method === undefined) {
      const answer = waiting.get(data.id);
      if (!answer) return;
      waiting.delete(data.id);
      clearTimeout(answer.timer);
      if (data.error) answer.reject(new Error(data.error.message));
      else answer.resolve(data.result ?? {});
      return;
    }
    if (data.method === 'ui/notifications/tool-input') heard.input(data.params?.arguments ?? {});
    else if (data.method === 'ui/notifications/tool-result') heard.result(data.params ?? {});
    else if (data.method === 'ui/notifications/host-context-changed') dress(data.params);
    else if (data.id !== undefined) {
      // Closing the card and pings need an answer; there's nothing to save.
      const known = data.method === 'ui/resource-teardown' || data.method === 'ping';
      post(
        known
          ? { id: data.id, result: {} }
          : { id: data.id, error: { code: -32601, message: 'Not supported' } },
      );
    }
  });

  let height = 0;
  const measure = () => {
    const now = Math.ceil(document.body.getBoundingClientRect().height);
    if (now === height) return;
    height = now;
    post({ method: 'ui/notifications/size-changed', params: { height } });
  };

  return {
    /** Says hello, then hands over what the tool was asked and answered. */
    async start(name, handlers) {
      Object.assign(heard, handlers);
      const hello = await ask('ui/initialize', {
        protocolVersion: '2026-01-26',
        appInfo: { name, version: '1.0.0' },
        appCapabilities: {},
      });
      can = hello.hostCapabilities ?? {};
      dress(hello.hostContext);
      post({ method: 'ui/notifications/initialized', params: {} });
      if ('ResizeObserver' in window) new ResizeObserver(measure).observe(document.body);
      measure();
    },
    canCall: () => Boolean(can.serverTools),
    canSay: () => Boolean(can.message),
    canOpen: () => Boolean(can.openLinks),
    /** Calls one of our tools through the app's own connection. Its structured answer, or null when it failed. */
    async call(name, args) {
      const result = await ask('tools/call', { name, arguments: args });
      return result.isError ? null : (result.structuredContent ?? null);
    },
    /** Opens a page in the owner's browser; false when the app wouldn't. */
    open: (url) =>
      ask('ui/open-link', { url }).then(
        (result) => !result.isError,
        () => false,
      ),
    /** Puts words in the chat as the owner's own message (the app may ask them first). */
    say: (text) =>
      ask('ui/message', { role: 'user', content: [{ type: 'text', text }] }).then(
        (result) => !result.isError,
        () => false,
      ),
  };
})();

/** An element with its class, words and children: `el('p', 'soft', 'Hello')`. Words are always text. */
// oxlint-disable-next-line no-unused-vars -- as above
const el = (tag, className, ...children) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((child) => child !== null && child !== undefined));
  return node;
};
