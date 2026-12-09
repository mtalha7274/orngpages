let viewportWidth = 1024;

/** Simulated viewport width for `window.matchMedia` (jsdom has none). Reset to 1024 after each test. */
export function setViewportWidth(width: number) {
  viewportWidth = width;
}

export function resetViewport() {
  viewportWidth = 1024;
}

export function installMatchMedia() {
  window.matchMedia = (query: string): MediaQueryList => {
    const minWidth = /min-width:\s*(\d+)px/.exec(query);
    const maxWidth = /max-width:\s*(\d+)px/.exec(query);
    const matches =
      (minWidth ? viewportWidth >= Number(minWidth[1]) : true) &&
      (maxWidth ? viewportWidth <= Number(maxWidth[1]) : true) &&
      Boolean(minWidth || maxWidth);
    return {
      matches,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
      dispatchEvent: () => false,
    };
  };
}
