import { useState } from 'react';
import { Price, useAuth, useMutation, useRecords } from '@orngpages/site-kit';
import AppShell from '../components/app/AppShell';
import HighlightCard from '../components/app/HighlightCard';
import PageHeader from '../components/app/PageHeader';
import SignInCard from '../components/app/SignInCard';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { cn } from '../lib/utils';
import { NAV, OPENING } from '../nav';

export default function Book() {
  const { user, loading: authLoading } = useAuth();
  const barbers = useRecords('barbers', { limit: 20 });
  const services = useRecords('services', { sort: 'price', limit: 20 });
  const [barberId, setBarberId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState('');
  const taken = useRecords('taken', { where: { barberId, day }, limit: 100 });
  const bookings = useMutation('bookings');
  const slots = useMutation('taken');
  const [saving, setSaving] = useState(false);
  const [clash, setClash] = useState(false);
  const [booked, setBooked] = useState(false);

  if (authLoading) return null;
  if (!user) return <SignInCard title="Book your next cut" />;
  if (booked) {
    return (
      <AppShell nav={NAV}>
        <HighlightCard eyebrow="Booked" title={day + ' at ' + time} description="See you then." />
      </AppShell>
    );
  }

  const busy = new Set(taken.records.map((slot) => slot.time));
  const chip = (active: boolean) =>
    cn(
      'rounded-full border px-4 py-2 text-sm',
      active ? 'border-primary bg-primary text-primary-foreground' : 'border-border',
    );

  return (
    <AppShell nav={NAV}>
      <div className="mx-auto max-w-lg space-y-6">
        <PageHeader title="Book" />
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Barber</h2>
          <div className="flex flex-wrap gap-2">
            {barbers.records.map((barber) => (
              <button
                key={barber.id}
                type="button"
                className={chip(barberId === barber.id)}
                onClick={() => setBarberId(barber.id)}
              >
                {barber.name}
              </button>
            ))}
          </div>
        </section>
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Service</h2>
          <div className="grid gap-2">
            {services.records.map((service) => (
              <button
                key={service.id}
                type="button"
                className={cn(chip(serviceId === service.id), 'flex justify-between rounded-xl')}
                onClick={() => setServiceId(service.id)}
              >
                <span>
                  {service.name} · {service.minutes} min
                </span>
                <Price value={service.price} />
              </button>
            ))}
          </div>
        </section>
        <div className="space-y-2">
          <Label htmlFor="day">Day</Label>
          <Input
            id="day"
            type="date"
            value={day}
            onChange={(event) => setDay(event.target.value)}
          />
        </div>
        <section className="space-y-2">
          <h2 className="text-sm font-semibold">Time</h2>
          <div className="grid grid-cols-4 gap-2">
            {OPENING.map((slot) => (
              <button
                key={slot}
                type="button"
                disabled={!barberId || busy.has(slot)}
                className={cn(chip(time === slot), 'disabled:opacity-40')}
                onClick={() => setTime(slot)}
              >
                {slot}
              </button>
            ))}
          </div>
        </section>
        <Button
          className="w-full"
          size="lg"
          disabled={!barberId || !serviceId || !time || saving}
          onClick={async () => {
            // No double booking: the slot is checked, then taken, in the screen.
            if (busy.has(time)) {
              setClash(true);
              return;
            }
            setSaving(true);
            await slots.create({ barberId, day, time });
            await bookings.create({
              customerId: user.id,
              barberId,
              serviceId,
              day,
              time,
              status: 'booked',
            });
            setSaving(false);
            setBooked(true);
          }}
        >
          {saving ? 'Booking' : 'Book'}
        </Button>
        {clash ? (
          <p role="alert" className="text-sm text-destructive">
            That time was just taken. Pick another.
          </p>
        ) : null}
      </div>
    </AppShell>
  );
}
