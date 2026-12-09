import { useMutation, useRecords, useRouteParams } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DetailView from '../components/app/DetailView';
import { Button } from '../components/ui/button';
import { NAV } from '../nav';

export default function Card() {
  const { id } = useRouteParams();
  const cards = useRecords('cards', { limit: 100 });
  const columns = useRecords('columns', { limit: 20 });
  const remove = useMutation('cards');
  const card = cards.records.find((record) => record.id === id);
  const column = columns.records.find((record) => record.id === card?.columnId);

  return (
    <AppShell nav={NAV}>
      <DetailView
        back={{ to: '/', label: 'Board' }}
        loading={cards.loading}
        title={card?.title ?? 'Card'}
        subtitle={column?.name}
        facts={[
          { label: 'Priority', value: card?.priority ?? 'Normal' },
          { label: 'Due', value: card?.due ?? 'No date' },
        ]}
        actions={
          card ? (
            <Button
              variant="outline"
              disabled={remove.pending}
              onClick={() => void remove.remove(card.id)}
            >
              Delete
            </Button>
          ) : null
        }
      >
        <p className="whitespace-pre-line">{card?.notes}</p>
      </DetailView>
    </AppShell>
  );
}
