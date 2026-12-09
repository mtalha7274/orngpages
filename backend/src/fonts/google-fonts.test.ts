import { describe, expect, it } from 'vitest';
import { type FetchCss, googleCssUrl, lookupGoogleFont } from './google-fonts';

/** A stand-in for fonts.googleapis.com: these families, in these weights. */
const CATALOGUE: Record<string, number[]> = {
  'Roboto Slab': [100, 200, 300, 400, 500, 600, 700, 800, 900],
  'Kaushan Script': [400],
  Ubuntu: [300, 400, 500, 700],
};

const fakeFetch: FetchCss = async (url) => {
  const parsed = new URL(url);
  expect(parsed.hostname).toBe('fonts.googleapis.com');
  const [family, axis] = (parsed.searchParams.get('family') ?? '').split(':');
  const weight = Number(axis?.replace('wght@', ''));
  const weights = CATALOGUE[family!];
  if (!weights?.includes(weight)) return null;
  return `/* latin */\n@font-face {\n  font-family: '${family}';\n  font-weight: ${weight};\n  src: url(https://fonts.gstatic.com/s/x.woff2) format('woff2');\n}\n`;
};

const offline: FetchCss = async () => null;

describe('lookupGoogleFont', () => {
  it('finds a family with the weights Google serves, asking only fonts.googleapis.com', async () => {
    await expect(lookupGoogleFont('"roboto slab"', fakeFetch)).resolves.toEqual({
      family: 'Roboto Slab',
      weights: [300, 400, 500, 600, 700, 800, 900],
    });
    await expect(lookupGoogleFont('Kaushan Script', fakeFetch)).resolves.toEqual({
      family: 'Kaushan Script',
      weights: [400],
    });
    expect(googleCssUrl('Roboto Slab', 700)).toBe(
      'https://fonts.googleapis.com/css2?family=Roboto+Slab:wght@700&display=swap',
    );
  });

  it('is null for an unknown family, a denied licence, a bad name, or Google unreachable', async () => {
    await expect(lookupGoogleFont('Not A Real Face', fakeFetch)).resolves.toBeNull();
    await expect(lookupGoogleFont('Ubuntu', fakeFetch)).resolves.toBeNull();
    await expect(lookupGoogleFont('x";}body{', fakeFetch)).resolves.toBeNull();
    await expect(lookupGoogleFont('Roboto Slab', offline)).resolves.toBeNull();
  });
});
