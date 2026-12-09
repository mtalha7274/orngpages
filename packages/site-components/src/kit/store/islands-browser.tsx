// DYNAMIC-SITES-PLAN §13.1, DY3.2: the store islands bundle (`/_assets/store-islands.<hash>.js`), loaded only by pages
// with an island. Finds each island's marker, reads the props serialized next to it and renders its view there.
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { ISLAND_ATTRIBUTE, ISLAND_PROPS_ATTRIBUTE, ISLAND_VIEWS } from './index';

function mountIslands(): void {
  for (const element of document.querySelectorAll<HTMLElement>(`[${ISLAND_ATTRIBUTE}]`)) {
    const View = ISLAND_VIEWS[element.getAttribute(ISLAND_ATTRIBUTE) ?? ''];
    if (!View) {
      continue;
    }
    let props: object;
    try {
      props = JSON.parse(element.getAttribute(ISLAND_PROPS_ATTRIBUTE) ?? '{}') as object;
    } catch {
      continue;
    }
    // A fresh render that replaces the server's HTML when it commits, rather than hydration: the cart lives in this
    // browser, so the first browser render differs from the prerendered one anyway (counts, lines).
    const Island = View as unknown as (props: object) => ReactNode;
    createRoot(element).render(<Island {...props} />);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountIslands, { once: true });
} else {
  mountIslands();
}
