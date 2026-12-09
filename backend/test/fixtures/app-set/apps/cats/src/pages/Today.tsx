import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import { Shirt } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import PageHeader from '../components/app/PageHeader';
import PhotoCard from '../components/app/PhotoCard';
import { Button } from '../components/ui/button';
import { NAV, average } from '../nav';

export default function Today() {
  const { user } = useAuth();
  const outfits = useRecords('outfits', { sort: '-wornOn', limit: 1 });
  const cats = useRecords('cats', { limit: 10 });
  const verdicts = useRecords('verdicts', { limit: 100 });
  const rate = useMutation('verdicts');
  const outfit = outfits.records[0];

  if (!outfits.loading && !outfit) {
    return (
      <AppShell nav={NAV}>
        <EmptyState icon={Shirt} title="No outfit today" description="Add one in Wardrobe." />
      </AppShell>
    );
  }

  const today = verdicts.records.filter((verdict) => verdict.outfitId === outfit?.id);
  const score = average(today.map((verdict) => verdict.paws));

  return (
    <AppShell nav={NAV}>
      <PageHeader
        title="Today's outfit"
        description={score === null ? 'Awaiting the panel' : score + ' paws out of 5'}
      />
      {outfit ? (
        <PhotoCard
          src={outfit.photo ?? ''}
          alt={outfit.title}
          title={outfit.title}
          subtitle={outfit.wornOn}
          aspect="portrait"
        />
      ) : null}
      <ul className="mt-6 space-y-3">
        {cats.records.map((cat) => {
          const verdict = today.find((entry) => entry.catId === cat.id);
          return (
            <li
              key={cat.id}
              className="flex items-center justify-between gap-3 rounded-xl border border-border p-3"
            >
              <span>
                <span className="font-medium">{cat.name}</span>
                <span className="block text-sm text-muted-foreground">
                  {verdict ? (verdict.reaction ?? verdict.paws + ' paws') : cat.catchphrase}
                </span>
              </span>
              <span className="flex gap-1">
                {[1, 3, 5].map((paws) => (
                  <Button
                    key={paws}
                    size="sm"
                    variant={verdict?.paws === paws ? 'default' : 'outline'}
                    disabled={!user || !outfit || rate.pending}
                    onClick={() =>
                      outfit && user
                        ? verdict
                          ? void rate.update(verdict.id, { paws, loggedById: user.id })
                          : void rate.create({
                              outfitId: outfit.id,
                              catId: cat.id,
                              paws,
                              loggedById: user.id,
                            })
                        : undefined
                    }
                  >
                    {paws}
                  </Button>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
    </AppShell>
  );
}
