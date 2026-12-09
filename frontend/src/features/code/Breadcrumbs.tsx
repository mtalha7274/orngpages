import { ChevronRight } from 'lucide-react';
import { useLayoutEffect, useRef } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { cn } from '@/lib/utils';
import { breadcrumbOf, childrenOf, parentOf, type TreeNode } from './file-tree';
import { FileIcon, FolderIcon } from './FileTree';
import { VSCODE_UI_FONT } from './vscode-ui';

const LIST = 'max-h-80 w-auto max-w-72 min-w-44 overflow-auto rounded-xl p-1';
const ITEM = cn(
  'h-[22px] gap-1.5 rounded-md px-2 py-0 text-[13px] data-current:font-semibold data-current:text-foreground',
  VSCODE_UI_FONT,
);

/**
 * CE1.10: the path above the editor, quiet like VS Code's breadcrumb. Each folder lists what's in it (folders open
 * as submenus), the file lists its neighbours, and the project's name lists the root. Arrows, Enter and Escape work
 * in every list (Radix menus).
 */
export function Breadcrumbs({
  rootName,
  path,
  nodes,
  onOpen,
}: {
  rootName: string;
  path: string;
  nodes: readonly TreeNode[];
  onOpen: (path: string) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  // On narrow screens the path scrolls sideways; the file stays in view.
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (nav) {
      nav.scrollLeft = nav.scrollWidth;
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- scrolls again whenever the path changes
  }, [path]);
  const picked = useRef(false);
  const pick = (next: string) => {
    picked.current = true;
    onOpen(next);
    focusEditor(next);
  };
  const segments = breadcrumbOf(path);
  return (
    <nav
      ref={navRef}
      aria-label="File path"
      className={cn(
        'flex h-6 shrink-0 [scrollbar-width:none] items-center overflow-x-auto bg-background px-2 text-[13px] text-muted-foreground sm:px-3 [&::-webkit-scrollbar]:hidden',
        VSCODE_UI_FONT,
      )}
    >
      <ol className="flex items-center">
        {segments.map((segment, index) => {
          const last = index === segments.length - 1;
          const entries = last
            ? (childrenOf(nodes, parentOf(path)) ?? []).filter((node) => node.kind === 'file')
            : (childrenOf(nodes, segment.path) ?? []);
          return (
            <li key={segment.path || '/'} className="flex shrink-0 items-center">
              {index > 0 && <ChevronRight aria-hidden className="size-3 shrink-0 opacity-50" />}
              <DropdownMenu>
                <DropdownMenuTrigger
                  title={last ? 'Files next to this one' : `What's in ${segment.name ?? rootName}`}
                  className={cn(
                    'flex h-5 items-center gap-1 rounded px-1 whitespace-nowrap transition-colors outline-none hover:bg-foreground/[0.05] hover:text-foreground focus-visible:bg-foreground/[0.07] focus-visible:text-foreground data-[state=open]:bg-foreground/[0.07] data-[state=open]:text-foreground',
                    last && 'text-foreground',
                  )}
                >
                  {last ? (
                    <FileIcon name={path} managed={false} />
                  ) : (
                    segment.name && <FolderIcon name={segment.name} />
                  )}
                  {segment.name ?? rootName}
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="start"
                  className={LIST}
                  // A picked file takes the focus to its editor, not back to the path (Escape still returns here).
                  onCloseAutoFocus={(event) => {
                    if (picked.current) {
                      picked.current = false;
                      event.preventDefault();
                    }
                  }}
                >
                  <Entries entries={entries} current={path} onOpen={pick} />
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** Focuses the picked file's editor once it shows (a new editor mounts for it; its label starts with the path). */
function focusEditor(path: string, tries = 20) {
  requestAnimationFrame(() => {
    const editor = [...document.querySelectorAll<HTMLElement>('.cm-content[aria-label]')].find(
      (element) =>
        element.getAttribute('aria-label') === path ||
        element.getAttribute('aria-label')?.startsWith(`${path},`),
    );
    if (editor) {
      editor.focus();
    } else if (tries > 0) {
      focusEditor(path, tries - 1);
    }
  });
}

function Entries({
  entries,
  current,
  onOpen,
}: {
  entries: readonly TreeNode[];
  current: string;
  onOpen: (path: string) => void;
}) {
  if (entries.length === 0) {
    return <p className="px-2 py-1 text-[13px] text-muted-foreground">Nothing here yet</p>;
  }
  return entries.map((node) =>
    node.kind === 'folder' ? (
      <DropdownMenuSub key={node.path}>
        <DropdownMenuSubTrigger
          data-current={current.startsWith(`${node.path}/`) ? '' : undefined}
          className={cn(ITEM, '[&>svg:last-child]:size-3.5 [&>svg:last-child]:opacity-50')}
        >
          <FolderIcon name={node.name} />
          <span className="min-w-0 flex-1 truncate">{node.name}</span>
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className={LIST}>
          <Entries entries={node.children} current={current} onOpen={onOpen} />
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    ) : (
      <DropdownMenuItem
        key={node.path}
        data-current={node.path === current ? '' : undefined}
        onSelect={() => onOpen(node.path)}
        className={ITEM}
      >
        <FileIcon name={node.name} managed={node.managed} image={node.image} />
        <span className="min-w-0 flex-1 truncate">{node.name}</span>
      </DropdownMenuItem>
    ),
  );
}
