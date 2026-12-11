import { describe, expect, it } from 'vitest';
import {
  foreignImageLinks,
  fromPackageLinks,
  mapStrings,
  packageLinkIds,
  remapIdsIn,
  toPackageLinks,
  uuidv7At,
  uuidv7Time,
} from './package-links';

const OLD_PROJECT = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const NEW_PROJECT = '0190ffff-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const OTHER_PROJECT = '0190eeee-c3d4-7e5f-8a9b-0c1d2e3f4a5b';
const ASSET = '01900000-0000-7000-8000-000000000001';
const NEW_ASSET = '01900000-0000-7000-8000-0000000000ff';

describe('package links (OS6.13)', () => {
  it('a project moved from S3 storage on localhost links every image at the new address', () => {
    const local = 'http://localhost:9000/orngpages-assets';
    const code = `<img src="${local}/assets/${OLD_PROJECT}/${ASSET}/1600.webp" srcSet="${local}/assets/${OLD_PROJECT}/${ASSET}/480.webp 480w" />`;
    const packed = toPackageLinks(code, `${local}/`, OLD_PROJECT);
    expect(packed).not.toContain('localhost');
    expect(packageLinkIds(packed)).toEqual(new Set([ASSET]));

    const missing = new Set<string>();
    const back = fromPackageLinks(
      packed,
      new Map([[ASSET, NEW_ASSET]]),
      'https://assets.example.com',
      NEW_PROJECT,
      missing,
    );
    expect(back).toBe(
      `<img src="https://assets.example.com/assets/${NEW_PROJECT}/${NEW_ASSET}/1600.webp" srcSet="https://assets.example.com/assets/${NEW_PROJECT}/${NEW_ASSET}/480.webp 480w" />`,
    );
    expect(missing.size).toBe(0);
  });

  it('a link to an image the package lacks stays as it is and is counted', () => {
    const missing = new Set<string>();
    const text = `orngpages-asset:${ASSET}/1600.webp`;
    expect(fromPackageLinks(text, new Map(), 'https://a.example', NEW_PROJECT, missing)).toBe(text);
    expect(missing).toEqual(new Set([ASSET]));
  });

  it("finds links to another project's images, which stay behind", () => {
    const base = 'https://assets.example.com';
    const found = foreignImageLinks(
      [
        `${base}/assets/${OTHER_PROJECT}/${ASSET}/960.webp and ${base}/assets/${OLD_PROJECT}/${ASSET}/960.webp`,
      ],
      base,
      OLD_PROJECT,
    );
    expect([...found]).toEqual([`${base}/assets/${OTHER_PROJECT}/${ASSET}/960.webp`]);
  });

  it('ids follow everywhere in the data, and prototype keys are dropped', () => {
    const ids = new Map([[ASSET, NEW_ASSET]]);
    const value = JSON.parse(
      `{"owner":"${ASSET}","file":"/_api/v1/files/${ASSET}","list":["x ${ASSET.toUpperCase()}"],"n":3,"__proto__":{"polluted":true}}`,
    );
    const mapped = mapStrings(value, (text) => remapIdsIn(text, ids)) as Record<string, unknown>;
    expect(mapped).toEqual({
      owner: NEW_ASSET,
      file: `/_api/v1/files/${NEW_ASSET}`,
      list: [`x ${NEW_ASSET}`],
      n: 3,
    });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('a new UUIDv7 keeps the old one’s time', () => {
    const at = Date.UTC(2026, 3, 5, 6, 7, 8, 9);
    const id = uuidv7At(at);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidv7Time(id)).toBe(at);
    expect(uuidv7At(at)).not.toBe(id);
  });
});
