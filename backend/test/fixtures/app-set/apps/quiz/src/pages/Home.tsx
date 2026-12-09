import { useState } from 'react';
import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import HighlightCard from '../components/app/HighlightCard';
import LoadingList from '../components/app/LoadingList';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { cn } from '../lib/utils';
import { NAV } from '../nav';

export default function Home() {
  const { user, loading: authLoading } = useAuth();
  const { records, loading } = useRecords('questions', { sort: 'createdAt', limit: 50 });
  const submit = useMutation('attempts');
  const [step, setStep] = useState(0);
  const [answers, setAnswers] = useState<number[]>([]);
  const [done, setDone] = useState(false);

  if (authLoading) return null;
  if (!user)
    return <SignInCard title="Ready for the quiz?" description="Sign in with your school email." />;

  const question = records[step];
  const choices = Array.isArray(question?.choices) ? question.choices.map(String) : [];

  return (
    <AppShell nav={NAV}>
      {loading ? (
        <LoadingList rows={4} />
      ) : done ? (
        <HighlightCard
          title="All done"
          description={
            'You got ' +
            records.filter((item, at) => item.answer === answers[at]).length +
            ' of ' +
            records.length +
            ' right.'
          }
        />
      ) : question ? (
        <div className="mx-auto max-w-lg space-y-4">
          <PageHeader
            title={'Question ' + (step + 1) + ' of ' + records.length}
            description={question.topic ?? undefined}
          />
          <p className="text-lg font-medium">{question.prompt}</p>
          <div className="grid gap-2">
            {choices.map((choice, index) => (
              <Button
                key={choice}
                variant="outline"
                className={cn(
                  'h-auto justify-start py-3 text-left',
                  answers[step] === index && 'border-primary',
                )}
                disabled={submit.pending}
                onClick={async () => {
                  const next = [...answers.slice(0, step), index];
                  setAnswers(next);
                  if (step + 1 < records.length) {
                    setStep(step + 1);
                  } else {
                    const score = records.filter((item, at) => item.answer === next[at]).length;
                    await submit.create({
                      studentId: user.id,
                      answers: next,
                      score,
                      total: records.length,
                      finishedAt: new Date().toISOString(),
                    });
                    setDone(true);
                  }
                }}
              >
                {choice}
              </Button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No questions yet.</p>
      )}
    </AppShell>
  );
}
