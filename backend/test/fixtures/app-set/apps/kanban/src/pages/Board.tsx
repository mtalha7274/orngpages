import { Link, useAuth, useMutation, useRecords, type RecordOf } from '@orngpages/site-kit';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import LoadingList from '../components/app/LoadingList';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { NAV } from '../nav';

export default function Board() {
  const { user, loading: authLoading } = useAuth();
  const columns = useRecords('columns', { sort: 'order', limit: 20 });
  const cards = useRecords('cards', { sort: 'rank', limit: 100 });
  const move = useMutation('cards');

  if (authLoading) return null;
  if (!user) return <SignInCard title="Your team's board" />;

  const ordered = columns.records;
  const shift = (card: RecordOf<'cards'>, step: number) => {
    const index = ordered.findIndex((column) => column.id === card.columnId);
    const target = ordered[index + step];
    if (!target) return;
    const last = cards.records
      .filter((other) => other.columnId === target.id)
      .reduce((top, other) => Math.max(top, other.rank), 0);
    void move.update(card.id, { columnId: target.id, rank: last + 1 });
  };

  return (
    <AppShell nav={NAV}>
      <PageHeader
        title="Board"
        actions={
          <Button asChild>
            <Link to="/new">New card</Link>
          </Button>
        }
      />
      {columns.loading ? (
        <LoadingList rows={3} />
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {ordered.map((column, index) => (
            <section
              key={column.id}
              aria-label={column.name}
              className="rounded-xl border border-border bg-muted/40 p-3"
            >
              <h2 className="mb-3 text-sm font-semibold">{column.name}</h2>
              <ul className="space-y-2">
                {cards.records
                  .filter((card) => card.columnId === column.id)
                  .map((card) => (
                    <li key={card.id} className="rounded-lg border border-border bg-background p-3">
                      <Link
                        to={'/cards/' + card.id}
                        className="font-medium text-foreground no-underline"
                      >
                        {card.title}
                      </Link>
                      <div className="mt-2 flex items-center gap-2">
                        {card.priority === 'High' ? <Badge>High</Badge> : null}
                        {card.due ? (
                          <span className="text-xs text-muted-foreground">Due {card.due}</span>
                        ) : null}
                        <span className="ml-auto flex gap-1">
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Move left"
                            disabled={index === 0 || move.pending}
                            onClick={() => shift(card, -1)}
                          >
                            <ChevronLeft className="size-4" />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            aria-label="Move right"
                            disabled={index === ordered.length - 1 || move.pending}
                            onClick={() => shift(card, 1)}
                          >
                            <ChevronRight className="size-4" />
                          </Button>
                        </span>
                      </div>
                    </li>
                  ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </AppShell>
  );
}
