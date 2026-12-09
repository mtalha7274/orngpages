import type { RenderAsset } from '@repo/shared';

/** Gradient SVG as a data URI: realistic dimensions, no network, identical output every run. */
function placeholderImage(label: string, hue: number, width: number, height: number): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 65% 55%)"/><stop offset="1" stop-color="hsl(${(hue + 40) % 360} 65% 32%)"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><text x="50%" y="50%" fill="#fff" font-family="sans-serif" font-size="${Math.round(width / 18)}" text-anchor="middle" dominant-baseline="middle">${label}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function asset(id: string, label: string, hue: number, width = 1600, height = 1067): RenderAsset {
  const url = placeholderImage(label, hue, width, height);
  return {
    id,
    url,
    alt: label,
    width,
    height,
    variants: [
      { width: 800, url },
      { width, url },
    ],
  };
}

export const FIXTURE_IMAGE_IDS = [
  'pool-1',
  'pool-2',
  'team',
  'before-after',
  'tiles',
  'equipment',
] as const;

export const FIXTURE_ASSETS: Readonly<Record<string, RenderAsset>> = {
  'pool-1': asset('pool-1', 'Sparkling backyard pool', 195),
  'pool-2': asset('pool-2', 'Pool at dusk', 225),
  team: asset('team', 'Our team at work', 150),
  'before-after': {
    ...asset('before-after', 'Before and after a cleaning', 30),
    attribution: {
      source: 'pexels',
      photographer: 'Jordan Rivera',
      photographerUrl: 'https://www.pexels.com/@jordan-rivera',
      sourceUrl: 'https://www.pexels.com/photo/123456',
    },
  },
  tiles: asset('tiles', 'New tile work', 260),
  equipment: asset('equipment', 'Pump installation', 100),
  logo: asset('logo', 'Crystal Clear Pools', 200, 480, 160),
};
