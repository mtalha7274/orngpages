import { useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import { CalendarDays } from 'lucide-react';
import AppShell from '../components/app/AppShell';
import EmptyState from '../components/app/EmptyState';
import ListItem from '../components/app/ListItem';
import LoadingList from '../components/app/LoadingList';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { NAV } from '../nav';

export default function Bookings() {
  const { user, loading: authLoading } = useAuth();
  const bookings = useRecords('bookings', {
    where: { customerId: user?.id ?? '' },
    sort: 'day',
    limit: 50,
  });
  const barbers = useRecords('barbers', { limit: 20 });
  const services = useRecords('services', { limit: 20 });
  const cancel = useMutation('bookings');

  if (authLoading) return null;
  if (!user) return <SignInCard />;

  return (
    <AppShell nav={NAV}>
      <PageHeader title="My bookings" />
      {bookings.loading ? (
        <LoadingList rows={3} />
      ) : bookings.records.length === 0 ? (
        <EmptyState icon={CalendarDays} title="No bookings yet" />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {bookings.records.map((booking) => (
            <li key={booking.id} className="flex items-center pr-3">
              <div className="flex-1">
                <ListItem
                  title={booking.day + ' at ' + booking.time}
                  subtitle={
                    (services.records.find((s) => s.id === booking.serviceId)?.name ?? 'Cut') +
                    ' with ' +
                    (barbers.records.find((b) => b.id === booking.barberId)?.name ?? 'a barber')
                  }
                  meta={booking.status}
                />
              </div>
              {booking.status === 'booked' ? (
                <Button
                  variant="ghost"
                  disabled={cancel.pending}
                  onClick={() => void cancel.update(booking.id, { status: 'cancelled' })}
                >
                  Cancel
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </AppShell>
  );
}
