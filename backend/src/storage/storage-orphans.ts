const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * DATA-DELETION X2.1: the site folders (`assets/<id>/`, `sites/<id>/`) whose site has no `projects` row. A
 * soft-deleted site still has its row, so it isn't an orphan (it can be restored). Anything that isn't a site id
 * (`_library`, other shared folders) is never one. Read the ids *after* listing the folders: a site's row is
 * written before any of its files, so a folder listed first always has its row in the later read.
 */
export function findOrphanFolders(folders: string[], projectIds: Iterable<string>): string[] {
  const existing = new Set([...projectIds].map((id) => id.toLowerCase()));
  return folders.filter((folder) => UUID.test(folder) && !existing.has(folder.toLowerCase()));
}
