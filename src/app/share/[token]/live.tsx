'use client';

import { useEffect, useState } from 'react';
import { Avatar, Card, Chip, StaticMap } from '@/components/ui';
import { readShareAction } from '@/features/safety/actions';
import type { SharedTrip } from '@/features/safety/share';

const POLL_MS = 15_000;

const STATUS: Record<SharedTrip['status'], string> = {
  waiting: 'Waiting to start',
  on_the_way: 'On the way',
  ended: 'Trip ended',
};

export function ShareView({ trip }: { trip: SharedTrip | null }) {
  if (!trip) return <Card className="mt-4"><p>This link is no longer available.</p></Card>;
  return (
    <Card as="section" className="mt-4 space-y-3">
      <Chip tone={trip.status === 'on_the_way' ? 'brand' : 'muted'}>{STATUS[trip.status]}</Chip>
      <p className={trip.freshness.state === 'live' ? 'font-semibold text-brand' : 'text-muted'}>{trip.freshness.label}</p>
      {trip.location && <StaticMap lat={trip.location.lat} lng={trip.location.lng} />}
      <div className="flex items-center gap-3 border-t border-line pt-3">
        <Avatar name={trip.driver} size="lg" />
        <p className="min-w-0 break-words font-bold">{trip.driver}</p>
      </div>
      <dl className="space-y-2 text-sm">
        <div><dt className="text-muted">Route</dt><dd className="break-words font-medium">{trip.route}</dd></div>
        {trip.car && <div><dt className="text-muted">Car</dt><dd className="break-words font-medium">{trip.car}</dd></div>}
        <div><dt className="text-muted">Plate</dt><dd className="font-medium">{trip.plate}</dd></div>
      </dl>
    </Card>
  );
}

/** The share page is anonymous (no Realtime under RLS), so it polls a token-gated server action. */
export function ShareLive({ token, initial }: { token: string; initial: SharedTrip | null }) {
  const [trip, setTrip] = useState<SharedTrip | null>(initial);
  useEffect(() => {
    const t = setInterval(() => {
      void readShareAction(token).then(setTrip).catch(() => {});
    }, POLL_MS);
    return () => clearInterval(t);
  }, [token]);
  return <ShareView trip={trip} />;
}
