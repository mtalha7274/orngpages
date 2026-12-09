import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { endHandoff, isHandingOff, revealApp } from '@/lib/prerender-handoff';

/**
 * MARKETING-SEO-PLAN MS2.6: swaps the prerendered page for the app once the app's first screen has rendered. Render
 * it before the page itself and after `ScrollRestoration`: layout effects run in order, so the page's own (`Reveal`
 * measuring what's on screen) see the app already showing, and the first-load scroll reset is undone.
 */
export function PrerenderHandoff() {
  const [handingOff] = useState(isHandingOff);
  // Read during render, before this commit's scroll reset.
  const scrollY = useRef(handingOff ? window.scrollY : 0);
  const { pathname } = useLocation();
  const firstPath = useRef(pathname);

  useLayoutEffect(() => {
    if (handingOff) {
      revealApp(scrollY.current);
    }
  }, [handingOff]);

  useEffect(() => {
    if (handingOff && pathname !== firstPath.current) {
      endHandoff();
    }
  }, [handingOff, pathname]);

  return null;
}
