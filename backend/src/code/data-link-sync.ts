import {
  DATA_LINK_PATHS,
  type DataLinkPath,
  linkedCopy,
  recordPageCollections,
  sameData,
} from '@repo/shared/app';
import type { EntityManager } from 'typeorm';

/**
 * SHARED-DATA-PLAN SD2: a linked project's copy of its data home's four files (`app/schema.json`, `auth.json`,
 * `actions.json`, `settings.json`). The code store refreshes the copy before every save of a linked project and saves
 * a change to it in the home first (either project can change the data setup, SD0.2).
 */
export interface DataHome {
  id: string;
  name: string;
  /** The home's four files as saved now; null where it has none. */
  files: Map<DataLinkPath, string | null>;
}

/** The home a linked project uses, read in the save's transaction: same owner, not deleted. Null for any other
 * project, and for a link whose home is gone (the project then saves as its own). */
export async function loadDataHome(
  manager: EntityManager,
  project: { id: string; userId: string; dataHomeId?: string | null },
): Promise<DataHome | null> {
  if (!project.dataHomeId) return null;
  const [home] = await manager.query<{ id: string; name: string }[]>(
    `SELECT id, name FROM projects WHERE id = $1 AND "userId" = $2 AND "deletedAt" IS NULL`,
    [project.dataHomeId, project.userId],
  );
  if (!home) return null;
  const rows = await manager.query<{ path: string; content: string }[]>(
    `SELECT path, content FROM project_files WHERE "projectId" = $1 AND path = ANY($2::text[])`,
    [home.id, [...DATA_LINK_PATHS]],
  );
  const files = new Map<DataLinkPath, string | null>(DATA_LINK_PATHS.map((path) => [path, null]));
  for (const row of rows) files.set(row.path as DataLinkPath, row.content);
  return { id: home.id, name: home.name, files };
}

/** Puts the home's current files into `files` where they say something else; returns the paths it changed. */
export function refreshLinkedFiles(files: Map<string, string>, home: DataHome): DataLinkPath[] {
  const changed: DataLinkPath[] = [];
  for (const path of DATA_LINK_PATHS) {
    const want = linkedCopy(path, home.files.get(path) ?? null);
    if (sameData(path, files.get(path) ?? null, want)) continue;
    if (want === null) files.delete(path);
    else files.set(path, want);
    changed.push(path);
  }
  return changed;
}

/** The four files a save changed compared with the home's, which the home must take first. */
export function dataChangedFromHome(
  files: ReadonlyMap<string, string>,
  home: DataHome,
): DataLinkPath[] {
  return DATA_LINK_PATHS.filter(
    (path) => !sameData(path, files.get(path) ?? null, home.files.get(path) ?? null),
  );
}

/** The kit's store pieces: a linked site never takes orders; the shop stays in its data home. */
const STORE_PIECE_RE = /<(?:AddToCart|Cart|CartButton|Checkout|OrderStatus)\b/;

/** Why a linked project can't save these files, or null. */
export function linkedSaveRefusal(
  files: ReadonlyMap<string, string>,
  home: DataHome,
): { message: string; hint: string } | null {
  const pages = recordPageCollections(files.get('app/schema.json'));
  if (pages.length > 0) {
    return {
      message: `${pages.join(', ')} can't have record pages (like /shop/:slug) here: this project uses the data of ${home.name}, which keeps those pages.`,
      hint: 'Take "pages" out of those collections. To show one record on this site, add an app page with a route parameter (render "app", a path like /bookings/:id) that reads it with useRecords.',
    };
  }
  const store = [...files].find(
    ([path, content]) => /^src\/.*\.[jt]sx?$/.test(path) && STORE_PIECE_RE.test(content),
  );
  if (store) {
    return {
      message: `${store[0]} uses the store (cart, checkout or order status), but this project uses the data of ${home.name}: the shop stays there.`,
      hint: `Leave the cart and checkout to ${home.name}'s site. This site can list the products, or link to ${home.name}'s shop.`,
    };
  }
  return null;
}
