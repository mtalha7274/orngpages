/** WCAG AA minimum for normal-size text. */
export const AA_TEXT_CONTRAST = 4.5;

type Rgb = readonly [red: number, green: number, blue: number];
type Hsl = readonly [hue: number, saturation: number, lightness: number];

export function hexToRgb(hex: string): Rgb {
  const digits = /^#?([0-9a-f]{6})$/i.exec(hex)?.[1];
  if (!digits) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  const value = Number.parseInt(digits, 16);
  return [Math.floor(value / 65_536) % 256, Math.floor(value / 256) % 256, value % 256];
}

function channelToHex(channel: number): string {
  return Math.round(Math.min(255, Math.max(0, channel)))
    .toString(16)
    .padStart(2, '0');
}

export function rgbToHex([red, green, blue]: Rgb): string {
  return `#${channelToHex(red)}${channelToHex(green)}${channelToHex(blue)}`;
}

function linearChannel(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.040_45 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const [red, green, blue] = hexToRgb(hex);
  return 0.2126 * linearChannel(red) + 0.7152 * linearChannel(green) + 0.0722 * linearChannel(blue);
}

export function contrastRatio(first: string, second: string): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export function meetsAA(
  foreground: string,
  background: string,
  minimum = AA_TEXT_CONTRAST,
): boolean {
  return contrastRatio(foreground, background) >= minimum;
}

function rgbToHsl([red, green, blue]: Rgb): Hsl {
  const r = red / 255;
  const g = green / 255;
  const b = blue / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const lightness = (max + min) / 2;
  if (max === min) {
    return [0, 0, lightness];
  }
  const delta = max - min;
  const saturation = lightness > 0.5 ? delta / (2 - max - min) : delta / (max + min);
  let hue: number;
  if (max === r) {
    hue = (g - b) / delta + (g < b ? 6 : 0);
  } else if (max === g) {
    hue = (b - r) / delta + 2;
  } else {
    hue = (r - g) / delta + 4;
  }
  return [hue / 6, saturation, lightness];
}

function hslToRgb([hue, saturation, lightness]: Hsl): Rgb {
  if (saturation === 0) {
    const gray = lightness * 255;
    return [gray, gray, gray];
  }
  const q =
    lightness < 0.5
      ? lightness * (1 + saturation)
      : lightness + saturation - lightness * saturation;
  const p = 2 * lightness - q;
  const channel = (offset: number) => {
    let t = hue + offset;
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [channel(1 / 3) * 255, channel(0) * 255, channel(-1 / 3) * 255];
}

/**
 * The closest color to `foreground` (same hue and saturation, nudged lighter or darker) that reaches
 * `minimum` contrast on `background`. Used to suggest a fix when a theme fails AA.
 */
export function nearestAccessibleColor(
  foreground: string,
  background: string,
  minimum = AA_TEXT_CONTRAST,
): string {
  if (meetsAA(foreground, background, minimum)) {
    return foreground.toLowerCase();
  }
  const [hue, saturation, lightness] = rgbToHsl(hexToRgb(foreground));
  for (let step = 0.01; step <= 1; step += 0.01) {
    for (const candidateLightness of [lightness - step, lightness + step]) {
      if (candidateLightness >= 0 && candidateLightness <= 1) {
        const candidate = rgbToHex(hslToRgb([hue, saturation, candidateLightness]));
        if (meetsAA(candidate, background, minimum)) {
          return candidate;
        }
      }
    }
  }
  return relativeLuminance(background) > 0.18 ? '#000000' : '#ffffff';
}
