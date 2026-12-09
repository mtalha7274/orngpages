const ICON_HREF = '/favicon.svg';
let cachedImage: HTMLImageElement | null = null;

/** Toggles a small red dot on the tab's favicon while unread leads exist (F10.2.4). Best-effort: a missing
 * badge is never worth breaking the tab over, so every failure mode just no-ops. */
export function setFaviconDot(show: boolean) {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
  if (!link) {
    return;
  }
  if (!show) {
    link.href = ICON_HREF;
    return;
  }

  try {
    cachedImage ??= new Image();
    const image = cachedImage;
    image.addEventListener('load', () => {
      const size = 32;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d');
      if (!context) {
        return;
      }
      context.drawImage(image, 0, 0, size, size);
      context.beginPath();
      context.arc(size - 6, 6, 5, 0, Math.PI * 2);
      context.fillStyle = '#ef4444';
      context.fill();
      link.href = canvas.toDataURL('image/png');
    });
    image.src = ICON_HREF;
  } catch {
    // Canvas/CORS restrictions in some environments; leave the plain favicon in place.
  }
}
