import type { Project } from '@repo/shared';
import { useQuery } from '@tanstack/react-query';
import { useSingleOwner } from '@/features/platform/api';
import { CreditCard, Plus, Search, UserRound } from 'lucide-react';
import { type ReactNode, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { projectsQuery } from '@/features/projects/api';
import { projectHomePath } from '@/features/projects/home-redirect';
import { editedAgo } from '@/features/projects/site-status';
import { cn } from '@/lib/utils';
import { ProjectIcon } from './ProjectIcon';
import { useOpenNewProject } from '@/features/onboarding/NewProjectDialog';
import { useStartChoices } from '@/edition/registry';

interface Entry {
  id: string;
  label: string;
  hint?: string;
  icon: ReactNode;
  to: string;
}

const PAGES: Entry[] = [
  {
    id: 'new',
    label: 'New project',
    icon: <Plus aria-hidden className="size-4" />,
    to: '/onboarding/new',
  },
  {
    id: 'billing',
    label: 'Billing',
    icon: <CreditCard aria-hidden className="size-4" />,
    to: '/billing',
  },
  {
    id: 'account',
    label: 'Account',
    icon: <UserRound aria-hidden className="size-4" />,
    to: '/account',
  },
];

function projectEntry(project: Project): Entry {
  return {
    id: project.id,
    label: project.name,
    hint: `Edited ${editedAgo(project.updatedAt)}`,
    icon: <ProjectIcon project={project} />,
    to: projectHomePath(project),
  };
}

/** Find a project (or a page) by name and open it. Arrow keys move, Enter opens. */
export function SearchDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="top-[18%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-lg"
        aria-describedby={undefined}
      >
        <DialogTitle className="sr-only">Search</DialogTitle>
        {/* Mounted only while open, so the query starts empty each time. */}
        {open && <SearchBody onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SearchBody({ onDone }: { onDone: () => void }) {
  const navigate = useNavigate();
  const { data: projects = [] } = useQuery(projectsQuery());
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  // The edition's other ways to start (hosted: Templates), after New project.
  const startChoices = useStartChoices();
  // OPEN-SOURCE-PLAN OS1.2: a single-owner install has no billing.
  const singleOwner = useSingleOwner();

  const groups = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const matches = (label: string) => !needle || label.toLowerCase().includes(needle);
    return [
      {
        title: 'Projects',
        entries: projects
          .toSorted((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
          .filter((project) => matches(project.name))
          .map(projectEntry),
      },
      {
        title: 'Go to',
        entries: [
          PAGES[0]!,
          ...startChoices.map((choice): Entry => ({
            id: choice.id,
            label: choice.label,
            icon: <choice.icon aria-hidden className="size-4" />,
            to: choice.href(null),
          })),
          ...PAGES.slice(1),
        ].filter((page) => matches(page.label) && !(singleOwner && page.id === 'billing')),
      },
    ].filter((group) => group.entries.length > 0);
  }, [projects, query, startChoices, singleOwner]);
  const flat = groups.flatMap((group) => group.entries);

  const openNewProject = useOpenNewProject();
  const go = (entry: Entry | undefined) => {
    if (entry) {
      onDone();
      // MF9.3: with the AI chat off, New project is the popup that asks the owner's AI.
      if (entry.id === 'new' && openNewProject()) return;
      void navigate(entry.to);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2 border-b border-separator px-4">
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
              setActive((index) => Math.min(index + 1, flat.length - 1));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((index) => Math.max(index - 1, 0));
            } else if (event.key === 'Enter') {
              event.preventDefault();
              go(flat[active]);
            }
          }}
          placeholder="Search projects…"
          aria-label="Search projects"
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
        />
      </div>
      {/* The field keeps focus (the dialog focuses it on open): arrows move the highlight, Enter opens it. Each row is
       * also a plain link for the mouse and for Tab. */}
      <div className="max-h-[min(60vh,26rem)] overflow-y-auto p-2">
        {flat.length === 0 ? (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">
            No project called “{query.trim()}”.
          </p>
        ) : (
          groups.map((group) => (
            <div key={group.title} className="pb-1">
              <p className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                {group.title}
              </p>
              {group.entries.map((entry) => {
                const index = flat.indexOf(entry);
                return (
                  <Link
                    key={entry.id}
                    to={entry.to}
                    onMouseMove={() => setActive(index)}
                    onFocus={() => setActive(index)}
                    onClick={onDone}
                    className={cn(
                      'flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors duration-150 outline-none',
                      index === active && 'bg-foreground/[0.06]',
                    )}
                  >
                    <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
                      {entry.icon}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                    {entry.hint && (
                      <span className="shrink-0 text-xs text-muted-foreground">{entry.hint}</span>
                    )}
                  </Link>
                );
              })}
            </div>
          ))
        )}
      </div>
    </>
  );
}
