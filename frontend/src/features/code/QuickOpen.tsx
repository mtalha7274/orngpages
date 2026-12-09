import { Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { FileIcon } from './FileTree';
import { VSCODE_UI_FONT } from './vscode-ui';

const MAX_RESULTS = 50;

/** Every typed letter in order (`hro` finds `Hero.tsx`); the file name ranks above the folders. */
function score(path: string, query: string): number {
  if (!query) {
    return 1;
  }
  const lower = path.toLowerCase();
  const name = lower.slice(lower.lastIndexOf('/') + 1);
  if (name.includes(query)) {
    return 3;
  }
  if (lower.includes(query)) {
    return 2;
  }
  let at = 0;
  for (const char of query) {
    at = lower.indexOf(char, at);
    if (at === -1) {
      return 0;
    }
    at += 1;
  }
  return 1;
}

/** D3.4 / CE1.10: Cmd/Ctrl+P, jump to any file by typing part of its path. */
export function QuickOpen({
  open,
  onOpenChange,
  paths,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  paths: string[];
  onPick: (path: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => {
    const typed = query.trim().toLowerCase();
    return paths
      .map((path) => ({ path, score: score(path, typed) }))
      .filter((entry) => entry.score > 0)
      .toSorted((a, b) => b.score - a.score || a.path.localeCompare(b.path))
      .slice(0, MAX_RESULTS)
      .map((entry) => entry.path);
  }, [paths, query]);
  const index = Math.min(active, Math.max(results.length - 1, 0));

  const pick = (path: string | undefined) => {
    if (path) {
      onPick(path);
      onOpenChange(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setQuery('');
          setActive(0);
        }
        onOpenChange(next);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className={cn(
          'top-[20%] translate-y-0 gap-0 overflow-hidden p-0 text-[13px] sm:max-w-md',
          VSCODE_UI_FONT,
        )}
      >
        <DialogTitle className="sr-only">Go to file</DialogTitle>
        <DialogDescription className="sr-only">Type part of a file name</DialogDescription>
        <div className="flex items-center gap-2 border-b border-separator px-3">
          <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={(event) => {
              if (event.key === 'ArrowDown') {
                event.preventDefault();
                setActive(Math.min(index + 1, results.length - 1));
              } else if (event.key === 'ArrowUp') {
                event.preventDefault();
                setActive(Math.max(index - 1, 0));
              } else if (event.key === 'Enter') {
                event.preventDefault();
                pick(results[index]);
              }
            }}
            placeholder="Go to file"
            aria-label="Go to file"
            aria-describedby="quick-open-hint"
            className="h-10 min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-muted-foreground"
          />
        </div>
        <span id="quick-open-hint" className="sr-only">
          Up and down pick a file, Enter opens it.
        </span>
        {/* The field keeps focus; arrows move the highlight. Each file is a button for mouse and touch. */}
        <ul className="max-h-80 overflow-y-auto p-1.5">
          {results.length === 0 && (
            <li className="px-3 py-6 text-center text-muted-foreground">No file matches.</li>
          )}
          {results.map((path, position) => (
            <li key={path}>
              <button
                type="button"
                tabIndex={-1}
                aria-current={position === index ? 'true' : undefined}
                onMouseMove={() => setActive(position)}
                onClick={() => pick(path)}
                className={cn(
                  'flex h-[22px] w-full cursor-default items-center gap-1.5 rounded-md px-2 text-left',
                  position === index && 'bg-accent text-accent-foreground',
                )}
              >
                <FileIcon name={path} managed={false} />
                <span className="shrink-0 font-semibold">{path.split('/').pop()}</span>
                <span className="truncate text-muted-foreground">{path}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
