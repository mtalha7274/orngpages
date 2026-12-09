import { useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import DataTable from '../components/app/DataTable';
import PageHeader from '../components/app/PageHeader';
import { NAV } from '../nav';

export default function Today() {
  const today = new Date().toISOString().slice(0, 10);
  const bookings = useRecords('bookings', { where: { day: today }, sort: 'time', limit: 100 });
  const barbers = useRecords('barbers', { limit: 20 });
  return (
    <AppShell nav={NAV}>
      <PageHeader title="Today" description={bookings.records.length + ' bookings'} />
      <DataTable
        caption="Today's bookings"
        rows={bookings.records}
        loading={bookings.loading}
        getKey={(booking) => booking.id}
        columns={[
          {
            key: 'time',
            label: 'Time',
            render: (booking) => booking.time,
            sortValue: (booking) => booking.time,
          },
          {
            key: 'barber',
            label: 'Barber',
            render: (booking) =>
              barbers.records.find((barber) => barber.id === booking.barberId)?.name ?? '',
          },
          { key: 'status', label: 'Status', render: (booking) => booking.status },
        ]}
      />
    </AppShell>
  );
}
