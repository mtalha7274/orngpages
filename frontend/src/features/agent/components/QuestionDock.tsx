import { type ChatOption, OPTION_ID_SEPARATOR, OTHER_OPTION_ID } from '@repo/shared/agent';
import { ArrowUp, Check, ChevronLeft, ChevronRight, PencilLine } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** What the owner sends when they skip the planner's questions: it plans with its own defaults. */
const DECIDE_FOR_ME = 'Skip the questions and decide for me.';

interface Answer {
  ids: string[];
  /** What's said for this question: the picked labels, or the owner's own words. */
  text: string;
}

/** The shared bottom-sheet question shape. AI prompts use `OptionsPromptData`; fact questions may be text-only. */
export interface DockQuestion {
  question: string;
  options: ChatOption[];
  allowFreeText: boolean;
  multiSelect: boolean;
  planner: boolean;
}

interface QuestionDockProps {
  questions: DockQuestion[];
  /** `optionId` is every pick joined with `OPTION_ID_SEPARATOR` (`OTHER_OPTION_ID` for a written answer). `answers`:
   * each question's own answer (null when skipped), for callers that save them field by field. */
  onAnswer: (optionId: string | null, text: string, answers: (string | null)[]) => void;
  /** The owner closed the questions to write their own message. */
  onDismiss: () => void;
}

const rowClass =
  'pressable flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm transition-colors hover:bg-mist focus-visible:bg-mist focus-visible:outline-none';
const markerClass =
  'inline-flex size-6 shrink-0 items-center justify-center rounded-lg bg-mist text-xs font-medium tabular-nums text-muted-foreground';

/**
 * PLAN-MODE-PLAN PM3: the AI's questions, asked in place of the message field (like Claude's): one question at a
 * time with numbered answers, the recommended one tagged, "Something else" to write your own, and Skip. The
 * planner's questions are answered together in one message; any other question sends on its first answer.
 */
export function QuestionDock({ questions, onAnswer, onDismiss }: QuestionDockProps) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<(Answer | null)[]>(() => questions.map(() => null));
  const [picked, setPicked] = useState<string[]>([]);
  const [writing, setWriting] = useState(false);
  const [written, setWritten] = useState('');
  const writeRef = useRef<HTMLInputElement>(null);
  const dockRef = useRef<HTMLFieldSetElement>(null);
  const question = questions[index]!;
  const together = questions.length > 1;
  const planner = questions.some((entry) => entry.planner);
  const textOnly = question.options.length === 0;

  // Each question starts fresh, with what was answered before (when going back) already picked.
  useEffect(() => {
    const previous = answers[index];
    setPicked(previous?.ids.filter((id) => id !== OTHER_OPTION_ID) ?? []);
    const own = previous?.ids.includes(OTHER_OPTION_ID) ?? false;
    setWriting(textOnly || own);
    setWritten(own ? (previous?.text ?? '') : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the question changes
  }, [index, textOnly]);

  const finish = (all: (Answer | null)[]) => {
    const given = all.filter((answer): answer is Answer => answer !== null);
    const ids = given.flatMap((answer) => answer.ids);
    const text = together
      ? questions
          .map((entry, at) => `${entry.question} ${all[at]?.text ?? 'You decide.'}`)
          .join('\n')
      : (given[0]?.text ?? '');
    onAnswer(
      ids.length > 0 ? ids.join(OPTION_ID_SEPARATOR) : null,
      text,
      all.map((entry) => entry?.text ?? null),
    );
  };

  const answer = (next: Answer) => {
    const all = answers.map((entry, at) => (at === index ? next : entry));
    setAnswers(all);
    if (index < questions.length - 1) {
      setIndex(index + 1);
    } else {
      finish(all);
    }
  };

  const labelsOf = (ids: string[]) =>
    question.options.filter((option) => ids.includes(option.id)).map((option) => option.label);

  const pick = (id: string) => {
    if (question.multiSelect) {
      setPicked((current) =>
        current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id],
      );
      return;
    }
    answer({ ids: [id], text: labelsOf([id]).join(', ') });
  };

  const submitPicked = () => {
    const own = written.trim();
    const ids = own ? [...picked, OTHER_OPTION_ID] : picked;
    if (ids.length > 0) {
      answer({ ids, text: [...labelsOf(picked), ...(own ? [own] : [])].join(', ') });
    }
  };

  const submitWritten = () => {
    if (question.multiSelect) {
      submitPicked();
    } else if (written.trim()) {
      answer({ ids: [OTHER_OPTION_ID], text: written.trim() });
    }
  };

  const skip = () => (planner ? onAnswer(null, DECIDE_FOR_ME, []) : onDismiss());

  // Number keys pick an answer and Escape skips, but only keys meant for the questions: an answer can start a paid
  // build. Not a shortcut, a key held down, one already used, or one pressed in another field or an open dialog.
  const keys = useMemo(
    () => (event: KeyboardEvent) => {
      const dock = dockRef.current;
      const target = event.target as Node | null;
      const inside = Boolean(dock?.contains(target));
      if (
        !dock ||
        // On another tab. (jsdom has no `checkVisibility`.)
        ('checkVisibility' in dock && !dock.checkVisibility()) ||
        event.defaultPrevented ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        target instanceof HTMLInputElement ||
        !(inside || target === document.body)
      ) {
        return;
      }
      const number = Number(event.key);
      if (Number.isInteger(number) && number >= 1 && number <= question.options.length) {
        event.preventDefault();
        pick(question.options[number - 1]!.id);
      } else if (event.key === 'Escape' && inside) {
        // With the focus nowhere it may be closing something else on the page.
        skip();
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rebuilt per question and answer state
    [question, picked, answers, index],
  );
  useEffect(() => {
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [keys]);

  return (
    <div className="p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <fieldset
        ref={dockRef}
        aria-label="The AI's question"
        className="flex min-w-0 animate-rise flex-col gap-1 rounded-xl bg-card p-2 shadow-soft ring-1 ring-border"
      >
        <div className="flex items-start gap-2 px-2 pt-1.5 pb-1">
          <p
            key={index}
            className="flex-1 animate-in text-[0.9375rem] font-medium duration-300 fade-in"
          >
            {question.question}
          </p>
          {together && (
            <div className="flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums">
              <button
                type="button"
                aria-label="Previous question"
                disabled={index === 0}
                onClick={() => setIndex(index - 1)}
                className="rounded-full p-1 hover:bg-mist disabled:opacity-40"
              >
                <ChevronLeft aria-hidden className="size-3.5" />
              </button>
              {index + 1} of {questions.length}
              <button
                type="button"
                aria-label="Next question"
                disabled={index === questions.length - 1 || answers[index] === null}
                onClick={() => setIndex(index + 1)}
                className="rounded-full p-1 hover:bg-mist disabled:opacity-40"
              >
                <ChevronRight aria-hidden className="size-3.5" />
              </button>
            </div>
          )}
        </div>
        <ol key={index} className="flex stagger flex-col">
          {question.options.map((option, at) => {
            const selected = picked.includes(option.id);
            return (
              <li key={option.id}>
                <button
                  type="button"
                  aria-pressed={question.multiSelect ? selected : undefined}
                  onClick={() => pick(option.id)}
                  className={cn(rowClass, selected && 'bg-mist')}
                >
                  <span
                    aria-hidden
                    className={cn(markerClass, selected && 'bg-primary text-primary-foreground')}
                  >
                    {question.multiSelect && selected ? (
                      <Check aria-hidden className="size-3.5" />
                    ) : (
                      at + 1
                    )}
                  </span>
                  <span className="flex-1">{option.label}</span>
                  {option.recommended && (
                    <span className="shrink-0 text-xs text-muted-foreground">Recommended</span>
                  )}
                </button>
              </li>
            );
          })}
          {question.allowFreeText && (
            <li>
              {writing ? (
                <div className="flex min-h-11 items-center gap-3 rounded-lg bg-mist px-3 py-1.5">
                  <span aria-hidden className={cn(markerClass, 'bg-background')}>
                    <PencilLine aria-hidden className="size-3.5" />
                  </span>
                  <input
                    ref={writeRef}
                    value={written}
                    aria-label="Your own answer"
                    placeholder="Type your answer…"
                    maxLength={500}
                    className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                    onChange={(event) => setWritten(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        submitWritten();
                      } else if (event.key === 'Escape') {
                        setWriting(false);
                      }
                    }}
                  />
                  {!question.multiSelect && (
                    <Button
                      type="button"
                      size="icon-sm"
                      aria-label="Send answer"
                      disabled={!written.trim()}
                      onClick={submitWritten}
                    >
                      <ArrowUp aria-hidden className="size-3.5" />
                    </Button>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setWriting(true);
                    requestAnimationFrame(() => writeRef.current?.focus());
                  }}
                  className={rowClass}
                >
                  <span aria-hidden className={markerClass}>
                    <PencilLine aria-hidden className="size-3.5" />
                  </span>
                  <span className="flex-1 text-muted-foreground">Something else</span>
                </button>
              )}
            </li>
          )}
        </ol>
        <div className="flex items-center justify-end gap-1 px-1 pt-1">
          <Button type="button" variant="ghost" size="sm" onClick={skip}>
            Skip
          </Button>
          {question.multiSelect && (
            <Button
              type="button"
              size="sm"
              disabled={picked.length === 0 && !written.trim()}
              onClick={submitPicked}
            >
              {index < questions.length - 1 ? 'Next' : 'Send'}
            </Button>
          )}
        </div>
      </fieldset>
    </div>
  );
}
