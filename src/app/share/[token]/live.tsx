'use client';

import { useEffect, useState } from 'react';
import { readShareAction } from '@/features/safety/actions';
import type { SharedTrip } from '@/features/safety/share';

const POLL_MS = 15_000;

const STATUS: Record<SharedTrip['status'], string> = {
  waiting: 'Waiting to start',
  on_the_way: 'On the way',
  ended: 'Trip ended',
};

export function ShareView({ trip }: { trip: SharedTrip | null }) {
  if (!trip) return <p className="mt-4">This link is no longer available.</p>;
  return (
    <section className="mt-4 space-y-2">
      <p className="text-lg font-medium">{STATUS[trip.status]}</p>
      <p className={trip.freshness.state === 'live' ? 'font-medium text-green-700' : 'text-gray-700'}>{trip.freshness.label}</p>
      <dl className="text-sm text-gray-800">
        <dt className="font-medium">Route</dt><dd>{trip.route}</dd>
        <dt className="mt-1 font-medium">Driver</dt><dd>{trip.driver}</dd>
        <dt className="mt-1 font-medium">Car</dt><dd>{trip.car}</dd>
        <dt className="mt-1 font-medium">Plate</dt><dd>{trip.plate}</dd>
      </dl>
    </section>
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
