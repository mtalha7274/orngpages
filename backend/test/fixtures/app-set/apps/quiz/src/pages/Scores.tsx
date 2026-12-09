import { useAuth, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DataTable from '../components/app/DataTable';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import StatTiles from '../components/app/StatTiles';
import { NAV } from '../nav';

export default function Scores() {
  const { user, loading: authLoading } = useAuth();
  const { records, loading } = useRecords('attempts', { sort: '-finishedAt', limit: 50 });

  if (authLoading) return null;
  if (!user) return <SignInCard />;

  const best = records.reduce((top, attempt) => Math.max(top, attempt.score ?? 0), 0);
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Scores" />
      <div className="space-y-6">
        <StatTiles
          loading={loading}
          stats={[
            { label: 'Attempts', value: records.length },
            { label: 'Best score', value: best },
          ]}
        />
        <DataTable
          caption="Your attempts"
          rows={records}
          loading={loading}
          getKey={(attempt) => attempt.id}
          columns={[
            {
              key: 'when',
              label: 'When',
              render: (attempt) =>
                attempt.finishedAt
                  ? new Date(attempt.finishedAt).toLocaleDateString()
                  : 'Not finished',
              sortValue: (attempt) => attempt.finishedAt,
            },
            {
              key: 'score',
              label: 'Score',
              align: 'right',
              render: (attempt) => (attempt.score ?? 0) + ' / ' + (attempt.total ?? 0),
              sortValue: (attempt) => attempt.score,
            },
          ]}
        />
      </div>
    </AppShell>
  );
}
