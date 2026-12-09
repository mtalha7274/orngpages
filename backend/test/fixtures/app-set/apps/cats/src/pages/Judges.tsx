import { useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import PageHeader from '../components/app/PageHeader';
import ProfileView from '../components/app/ProfileView';
import { NAV, average } from '../nav';

export default function Judges() {
  const cats = useRecords('cats', { sort: 'name', limit: 10 });
  const verdicts = useRecords('verdicts', { limit: 100 });
  return (
    <AppShell nav={NAV}>
      <PageHeader title="The judges" />
      <div className="space-y-8">
        {cats.records.map((cat) => {
          const theirs = verdicts.records.filter((verdict) => verdict.catId === cat.id);
          return (
            <ProfileView
              key={cat.id}
              name={cat.name}
              photo={cat.photo ?? undefined}
              line={cat.temperament}
              about={cat.catchphrase}
              stats={[
                { label: 'Verdicts', value: theirs.length },
                {
                  label: 'Average',
                  value: average(theirs.map((verdict) => verdict.paws)) ?? 'None yet',
                },
              ]}
            />
          );
        })}
      </div>
    </AppShell>
  );
}
