import type { OwnerFact } from '@repo/shared';
import { ChevronRight, Lightbulb, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DockQuestion } from './QuestionDock';

/**
 * BUILDER-QUALITY-PLAN BQ5.3: facts only the owner knows, offered above the message field once the site is built.
 * The page leaves them out rather than showing a made-up one; a chip asks for one in the question dock, and the
 * answer goes to the AI as an ordinary message, which saves it to the business details and puts it on the page.
 */
const FACTS: Record<
  OwnerFact,
  { chip: string; question: string; message: (answer: string) => string }
> = {
  phone: {
    chip: 'Add your phone number',
    question:
      "What's the best phone number for customers?\n\nIt goes on your site and in your Google listing.",
    message: (answer) => `Our phone number is ${answer}. Please add it to the site.`,
  },
  hours: {
    chip: 'Add opening hours',
    question: 'When are you open?\n\nFor example: Mon–Fri 9–6, Sat 10–4, closed Sunday.',
    message: (answer) => `Our opening hours: ${answer}. Please add them to the site.`,
  },
  address: {
    chip: 'Add your address',
    question:
      "What's your address?\n\nIf customers don't come to you, write the area you cover instead.",
    message: (answer) =>
      `Our address (or the area we cover): ${answer}. Please add it to the site.`,
  },
};

export function factQuestion(fact: OwnerFact): DockQuestion {
  return {
    question: FACTS[fact].question,
    options: [],
    allowFreeText: true,
    multiSelect: false,
    planner: false,
  };
}

export function factMessage(fact: OwnerFact, answer: string): string {
  return FACTS[fact].message(answer.trim());
}

const storageKey = (projectId: string) => `orngpages:facts-not-now:${projectId}`;

function readNotNow(projectId: string): string {
  try {
    return localStorage.getItem(storageKey(projectId)) ?? '';
  } catch {
    return '';
  }
}

/** The facts still to offer: the missing ones, less those asked for in this visit, unless "Not now" was chosen for
 * exactly this set (a newly missing fact brings the row back). */
export function useMissingFacts(projectId: string, missing: readonly OwnerFact[]) {
  const [asked, setAsked] = useState<OwnerFact[]>([]);
  const [notNow, setNotNow] = useState(() => readNotNow(projectId));
  const open = missing.filter((fact) => !asked.includes(fact));
  const key = open.join(',');
  return {
    facts: key !== '' && key !== notNow ? open : [],
    markAsked: (fact: OwnerFact) => setAsked((current) => [...current, fact]),
    dismiss: () => {
      setNotNow(key);
      try {
        localStorage.setItem(storageKey(projectId), key);
      } catch {
        // Private mode: "Not now" lasts for this visit.
      }
    },
  };
}

/**
 * The suggestions row above the message field: a small heading, then one row of chips that scrolls sideways (with a
 * chevron while more are hidden), never wrapping into a block.
 */
export function MissingFactChips({
  facts,
  onAsk,
  onDismiss,
}: {
  facts: readonly OwnerFact[];
  onAsk: (fact: OwnerFact) => void;
  onDismiss: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = row.current;
    setMore(el !== null && el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  // Every render: the chips change with the facts (setting the same value doesn't render again).
  useEffect(measure);
  useEffect(() => {
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [measure]);

  return (
    <section aria-label="Suggestions" className="animate-rise px-3 pt-2">
      <div className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">
        <Lightbulb className="size-3.5" aria-hidden="true" />
        <span>Suggestions</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Not now"
          title="Not now"
          className="ml-auto grid size-6 place-items-center rounded-full transition-colors hover:bg-mist hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <X className="size-3" aria-hidden="true" />
        </button>
      </div>
      <div className="relative">
        <div
          ref={row}
          onScroll={measure}
          className="flex [scrollbar-width:none] gap-1 overflow-x-auto [&::-webkit-scrollbar]:hidden"
        >
          {facts.map((fact) => (
            <button
              key={fact}
              type="button"
              onClick={() => onAsk(fact)}
              className="h-7 shrink-0 pressable rounded-full bg-mist px-3 text-xs font-medium whitespace-nowrap text-foreground transition-colors hover:bg-border/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {FACTS[fact].chip}
            </button>
          ))}
        </div>
        {more && (
          <button
            type="button"
            aria-label="More suggestions"
            onClick={() => row.current?.scrollBy({ left: 160, behavior: 'smooth' })}
            className="absolute inset-y-0 right-0 grid w-10 place-items-center justify-end bg-linear-to-l from-background from-40% to-transparent text-foreground focus-visible:outline-none"
          >
            <ChevronRight className="size-3.5" aria-hidden="true" />
          </button>
        )}
      </div>
    </section>
  );
}
