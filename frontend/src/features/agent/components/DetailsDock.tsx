import type { DetailsFormData } from '@repo/shared/agent';
import { QuestionDock, type DockQuestion } from './QuestionDock';

/** Turn the old structured-data request into Claude-style questions, one at a time. */
export function detailsQuestions(details: DetailsFormData): DockQuestion[] {
  return details.fields.map((field, index) => ({
    question: [
      index === 0 ? details.intro : null,
      `${field.label}${field.required ? '' : ' (optional)'}`,
      field.hint,
    ]
      .filter(Boolean)
      .join('\n\n'),
    options:
      field.type === 'choice' ? (field.options ?? []).map((label) => ({ id: label, label })) : [],
    allowFreeText: true,
    multiSelect: false,
    planner: false,
  }));
}

interface DetailsDockProps {
  details: DetailsFormData;
  /** The answers as one message, and each field's own answer (in the form's field order). */
  onAnswer: (text: string, answers: (string | null)[]) => void;
  onDismiss: () => void;
}

/** Facts from the owner are a sequence of lightweight questions, never a form. */
export function DetailsDock({ details, onAnswer, onDismiss }: DetailsDockProps) {
  return (
    <QuestionDock
      questions={detailsQuestions(details)}
      onAnswer={(_optionId, text, answers) => onAnswer(text, answers)}
      onDismiss={onDismiss}
    />
  );
}
