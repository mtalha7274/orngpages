import { useEffect, useState } from 'react';

/** Tracks `visualViewport.height` so a fixed-height panel shrinks above the on-screen keyboard (F6.3.4). */
export function useVisualViewportHeight(): number | null {
  const [height, setHeight] = useState<number | null>(() => window.visualViewport?.height ?? null);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return undefined;
    }
    const onResize = () => setHeight(viewport.height);
    viewport.addEventListener('resize', onResize);
    return () => viewport.removeEventListener('resize', onResize);
  }, []);

  return height;
}
