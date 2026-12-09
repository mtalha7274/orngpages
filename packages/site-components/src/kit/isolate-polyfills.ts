// The prerender isolate is bare V8 (no DOM, no Node). React's server build only touches these at load time,
// and the legacy `renderToStaticMarkup` path is synchronous, so inert stand-ins are enough.
const g = globalThis as Record<string, unknown>;

if (typeof g.MessageChannel === 'undefined') {
  g.MessageChannel = class {
    port1 = { onmessage: null as unknown, postMessage() {}, close() {} };
    port2 = { onmessage: null as unknown, postMessage() {}, close() {} };
  };
}
if (typeof g.setTimeout === 'undefined') {
  g.setTimeout = () => 0;
  g.clearTimeout = () => {};
}
if (typeof g.TextEncoder === 'undefined') {
  g.TextEncoder = class {
    encode(value: string): Uint8Array {
      const bytes = unescape(encodeURIComponent(value));
      return Uint8Array.from(bytes, (char) => char.charCodeAt(0));
    }
    encodeInto(value: string, target: Uint8Array) {
      const bytes = this.encode(value);
      target.set(bytes.subarray(0, target.length));
      return { read: value.length, written: Math.min(bytes.length, target.length) };
    }
  };
}
if (typeof g.queueMicrotask === 'undefined') {
  g.queueMicrotask = (callback: () => void) => {
    // oxlint-disable-next-line promise/no-callback-in-promise -- this *is* the microtask scheduler
    void Promise.resolve().then(callback);
  };
}
