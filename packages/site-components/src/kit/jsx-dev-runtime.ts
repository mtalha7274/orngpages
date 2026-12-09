// `react/jsx-dev-runtime` for site bundles (EDIT-MODE-PLAN E1). Sites are compiled with esbuild's `jsxDev`, so every
// element carries where it was written. While the preview renders, host elements get that location as
// `data-orngpages-src="src/sections/Hero.tsx:42:7"` so edit mode can find (and remove) the exact JSX behind a tap.
// Published and build-check renders run with stamping off, so live sites never carry the attribute.
import type { ElementType } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';

export { Fragment };

interface Source {
  fileName?: string;
  lineNumber?: number;
  columnNumber?: number;
}

let stamping = false;
/** Kit components that forward `data-orngpages-src` to their root element. */
const forwarding = new WeakSet<object>();

export function forwardsSourceStamp(component: object): void {
  forwarding.add(component);
}

/** Renders `render()` with source stamps on. Rendering is synchronous, so a module flag is enough. */
export function setSourceStamps(enabled: boolean): void {
  stamping = enabled;
}

export function withSourceStamps<T>(enabled: boolean, render: () => T): T {
  const previous = stamping;
  stamping = enabled;
  try {
    return render();
  } finally {
    stamping = previous;
  }
}

export function jsxDEV(
  type: ElementType,
  props: Record<string, unknown>,
  key: string | undefined,
  isStaticChildren: boolean,
  source?: Source,
) {
  const stamp =
    stamping &&
    source?.fileName &&
    (typeof type === 'string' || (typeof type === 'function' && forwarding.has(type)));
  const finalProps = stamp
    ? {
        ...props,
        'data-orngpages-src': `${source.fileName!.replace(/^site:\//, '')}:${source.lineNumber}:${source.columnNumber}`,
      }
    : props;
  return (isStaticChildren ? jsxs : jsx)(type, finalProps, key);
}
