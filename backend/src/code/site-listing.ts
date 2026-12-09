import { FOLDER_KEEP_FILE, isManagedPath, sectionIdForFile, THEME_PATH } from '@repo/shared';
import { APP_SCHEMA_PATH } from '@repo/shared/app';
import { APP_DOC_PATH, APP_TYPES_PATH } from '../apps/app-doc.service';
import { readManifest } from './tools/site-edits';

/** What a file is, in a few words, for listings (the agent's `list_files`, the MCP server's). */
export function fileDescription(path: string, content: string): string {
  const lines = content.split('\n').length;
  if (isManagedPath(path)) {
    return path === 'src/App.tsx'
      ? 'managed, read-only: generated from site.json pages'
      : 'managed, read-only: runs the project locally, not used by the build';
  }
  if (path.endsWith('.md')) {
    return `notes, ${lines} lines`;
  }
  if (path === 'site.json') {
    return 'pages: address, title, description, menu label';
  }
  if (path === THEME_PATH) {
    return 'colours, fonts, corner radius, button style (use update_theme)';
  }
  if (path === 'src/Layout.tsx') {
    return `shared header + footer on every page, ${lines} lines`;
  }
  if (path === 'src/styles.css') {
    return `your own CSS, ${lines} lines`;
  }
  const sectionId = sectionIdForFile(path);
  if (sectionId) {
    return `section "${sectionId}", ${lines} lines`;
  }
  return `${lines} lines`;
}

/**
 * The site's pages, folders and every file with what it is: the body of the agent's `list_files`, shared with the MCP
 * server (MCP-SERVER-PLAN 4.6). Moved without a change; the agent's golden test (MC-T3) pins its output.
 */
export function siteListing(files: ReadonlyMap<string, string>) {
  const manifest = readManifest(files);
  // DYNAMIC-SITES-PLAN DY2.7: a site with an app also lists its generated, read-only backend description.
  const generated = files.has(APP_SCHEMA_PATH)
    ? [
        `${APP_DOC_PATH} (generated, read-only: what this site's backend has; read it before changing data or app/)`,
        `${APP_TYPES_PATH} (generated, read-only: each collection's fields and types)`,
      ]
    : [];
  return {
    pages: manifest.pages.map((page) => ({
      path: page.path,
      file: page.file,
      title: page.title,
      inMenu: page.inNav,
    })),
    // Folders first (empty ones hold only a hidden .gitkeep), then every file with what it is.
    folders: [
      ...new Set(
        [...files.keys()].flatMap((path) =>
          path
            .split('/')
            .slice(0, -1)
            .map((_, index, parts) => `${parts.slice(0, index + 1).join('/')}/`),
        ),
      ),
    ].toSorted(),
    files: [
      ...generated,
      ...[...files]
        .filter(([path]) => !path.endsWith(`/${FOLDER_KEEP_FILE}`))
        .map(([path, content]) => `${path} (${fileDescription(path, content)})`),
    ],
  };
}
