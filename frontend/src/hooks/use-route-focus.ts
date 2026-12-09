import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';

function focusMainHeading() {
  const heading = document.querySelector<HTMLElement>('main h1');
  if (!heading) {
    return;
  }
  if (!heading.hasAttribute('tabindex')) {
    heading.setAttribute('tabindex', '-1');
  }
  heading.focus({ preventScroll: true });
}

/** After client-side navigation, moves focus to the page's <h1> so screen readers announce the new page. */
export function useRouteFocus() {
  const { pathname } = useLocation();
  const focusedPathname = useRef(pathname);

  useEffect(() => {
    let frame = 0;
    if (focusedPathname.current !== pathname) {
      focusedPathname.current = pathname;
      frame = requestAnimationFrame(focusMainHeading);
    }
    return () => cancelAnimationFrame(frame);
  }, [pathname]);
}
