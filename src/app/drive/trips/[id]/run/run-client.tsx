'use client';

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import {
  arriveAtStopAction, boardPassengerAction, dropOffAction, endTripAction, markNoShowAction,
  sendQuickMessageAction, startTripAction, updateLocationAction,
} from '@/features/tripday/actions';
import { Avatar, Button, Card, Chip, RouteLine } from '@/components/ui';
import type { ChipTone } from '@/components/ui';
import { QUICK_MESSAGES } from '@/features/tripday/quick-texts';
import { EmergencySheet } from '@/features/safety/emergency-sheet';

type Passenger = { bookingId: string; name: string; pickupPosition: number; dropoffPosition: number; status: string };
type Stop = { position: number; name: string };

const SEND_EVERY_MS = 10_000;

function lagosClock(d: Date): string {
  return new Date(d.getTime() + 60 * 60_000).toISOString().slice(11, 16);
}

export function RunClient({
  instanceId, status: initialStatus, stops, passengers: initialPassengers, arrivals: initialArrivals, noShowWaitMinutes, contactCount,
}: {
  instanceId: string; status: string; stops: Stop[]; passengers: Passenger[];
  arrivals: Record<number, string>; noShowWaitMinutes: number; contactCount: number;
}) {
  const [arrivals, setArrivals] = useState(initialArrivals);
  const [clock, setClock] = useState(() => Date.now());
  const [status, setStatus] = useState(initialStatus);
  const [passengers, setPassengers] = useState(initialPassengers);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [geoNote, setGeoNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const lastSent = useRef(0);
  const geoSupported = useSyncExternalStore(
    () => () => {},
    () => 'geolocation' in navigator,
    () => true,
  );

  // Keep the screen on and report the position (at most every 10 s) while the trip is running.
  useEffect(() => {
    if (status !== 'in_progress') return;
    let lock: { release: () => Promise<void> } | null = null;
    const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
    if (wl) wl.request('screen').then((l) => { lock = l; }).catch(() => {});
    let watchId: number | null = null;
    if (geoSupported) {
      watchId = navigator.geolocation.watchPosition(
        (pos) => {
          const t = Date.now();
          if (t - lastSent.current < SEND_EVERY_MS) return;
          lastSent.current = t;
          void updateLocationAction(instanceId, {
            lat: pos.coords.latitude, lng: pos.coords.longitude, accuracyM: Math.round(pos.coords.accuracy),
          });
        },
        () => setGeoNote('Location is off. Allow location so passengers can see you.'),
        { enableHighAccuracy: true },
      );
    }
    return () => {
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (lock) void lock.release();
    };
  }, [status, instanceId, geoSupported]);

  useEffect(() => {
    const t = setInterval(() => setClock(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);

  const waiting = passengers.filter((p) => p.status === 'confirmed');
  const nextStop = stops.find((s) => waiting.some((p) => p.pickupPosition === s.position));

  function start() {
    startTransition(async () => {
      const r = await startTripAction(instanceId);
      if (r.ok) { setStatus('in_progress'); setMessage(null); } else setMessage(r.message);
    });
  }
  function board(e: React.FormEvent) {
    e.preventDefault();
    startTransition(async () => {
      const r = await boardPassengerAction(instanceId, code);
      if (r.ok) {
        setMessage(`${r.passenger} is on board.`);
        setCode('');
        setPassengers((cur) => cur.map((p) => (p.bookingId === r.bookingId ? { ...p, status: 'boarded' } : p)));
      } else setMessage(r.message);
    });
  }
  function arrive(position: number) {
    if (!geoSupported) { setMessage('This browser cannot share your location.'); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        startTransition(async () => {
          const r = await arriveAtStopAction(instanceId, position, { lat: pos.coords.latitude, lng: pos.coords.longitude });
          if (r.ok) {
            setArrivals((cur) => (cur[position] ? cur : { ...cur, [position]: new Date().toISOString() }));
            setMessage('Checked in.');
          } else setMessage(r.message);
        });
      },
      () => setMessage('Allow location to check in at the stop.'),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
    );
  }
  function noShow(bookingId: string) {
    startTransition(async () => {
      const r = await markNoShowAction(bookingId);
      if (r.ok) {
        setPassengers((cur) => cur.map((p) => (p.bookingId === bookingId ? { ...p, status: 'no_show' } : p)));
        setMessage('Marked as a no-show.');
      } else setMessage(r.message);
    });
  }
  function dropped(bookingId: string) {
    startTransition(async () => {
      const r = await dropOffAction(bookingId);
      if (!r.ok) { setMessage("Couldn't drop off this passenger."); return; }
      setPassengers((cur) => cur.map((p) => (p.bookingId === bookingId ? { ...p, status: 'completed' } : p)));
      if (r.ended) { setStatus('completed'); setMessage('Trip complete.'); } else setMessage('Dropped off.');
    });
  }
  function end() {
    startTransition(async () => {
      const r = await endTripAction(instanceId);
      if (r.ok) { setStatus('completed'); setMessage(`Trip ended. ${r.completed} completed, ${r.notBoarded} never boarded.`); }
      else setMessage(r.message);
    });
  }
  function quick(bookingId: string, text: string) {
    startTransition(async () => {
      const r = await sendQuickMessageAction(bookingId, text);
      setMessage(r.ok ? 'Message sent.' : "Couldn't send that message.");
    });
  }

  const statusChip = (st: string): { tone: ChipTone; label: string } =>
    st === 'boarded' ? { tone: 'brand', label: 'On board' }
      : st === 'confirmed' ? { tone: 'accent', label: 'Waiting' }
      : st === 'no_show' ? { tone: 'danger', label: 'No-show' }
      : { tone: 'muted', label: 'Dropped off' };
  const small = 'rounded-lg border border-line bg-white px-3 py-1.5 text-sm font-semibold text-brand disabled:opacity-50';

  return (
    <section className="space-y-4">
      {message && <p role="status" className="rounded-xl bg-brand-soft px-3 py-2 text-sm font-semibold text-brand">{message}</p>}
      {!geoSupported && status === 'in_progress' && <p role="alert" className="text-sm text-accent-ink">This browser cannot share your location.</p>}
      {geoNote && <p role="alert" className="text-sm text-accent-ink">{geoNote}</p>}
      {status === 'scheduled' && (
        <Button onClick={start} disabled={pending} full className="py-4 text-lg">Start trip</Button>
      )}
      {status === 'in_progress' && (
        <Card as="section" className="space-y-4">
          <p className="font-bold">{nextStop ? `Next stop: ${nextStop.name}` : 'No one is waiting at the next stops.'}</p>
          <form onSubmit={board} className="flex items-center gap-2">
            <label className="sr-only" htmlFor="code">Boarding code</label>
            <input id="code" inputMode="numeric" pattern="\d{4}" maxLength={4} value={code}
              onChange={(e) => setCode(e.target.value)} placeholder="0000" autoComplete="one-time-code"
              className="w-40 rounded-xl border border-line bg-white px-3 py-3 text-center font-mono text-3xl font-bold tracking-[0.4em] text-ink placeholder:text-line focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/30" />
            <Button type="submit" disabled={pending || code.length !== 4} className="flex-1">Board</Button>
          </form>
          <Button onClick={end} disabled={pending} variant="outline" className="!border-danger !text-danger" full>End trip</Button>
        </Card>
      )}
      {status !== 'scheduled' && status !== 'in_progress' && <p className="text-muted">This trip is {status.replace('_', ' ')}.</p>}
      {status !== 'completed' && status !== 'cancelled' && <EmergencySheet instanceId={instanceId} contactCount={contactCount} />}
      <Card as="section">
        <h2 className="mb-3 font-bold">Stops</h2>
        <RouteLine
          stops={stops.map((s) => ({
            name: s.name,
            time: arrivals[s.position] ? lagosClock(new Date(arrivals[s.position])) : undefined,
            dim: !!arrivals[s.position],
          }))}
        />
      </Card>
      <div>
        <h2 className="text-lg font-bold">Passengers by stop</h2>
        {stops.map((s) => {
          const here = passengers.filter((p) => p.pickupPosition === s.position);
          if (here.length === 0) return null;
          return (
            <div key={s.position} className="mt-3">
              <p className="break-words font-semibold">{s.name}</p>
              {status === 'in_progress' && (arrivals[s.position]
                ? <p className="text-sm text-muted">Arrived at {lagosClock(new Date(arrivals[s.position]))}</p>
                : <button type="button" onClick={() => arrive(s.position)} disabled={pending} className={`mt-1 ${small}`}>Arrived at {s.name}</button>)}
              <ul className="mt-2 space-y-2">
                {here.map((p) => {
                  const chip = statusChip(p.status);
                  return (
                    <Card as="li" key={p.bookingId} className="!p-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={p.name} size="sm" />
                        <p className="min-w-0 flex-1 break-words font-semibold">{p.name}</p>
                        <Chip tone={chip.tone}>{chip.label}</Chip>
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {status === 'in_progress' && p.status === 'boarded' && (
                          <button type="button" onClick={() => dropped(p.bookingId)} disabled={pending} className={small}>Dropped off</button>
                        )}
                        {status === 'in_progress' && p.status === 'confirmed' && arrivals[p.pickupPosition]
                          && clock >= new Date(arrivals[p.pickupPosition]).getTime() + noShowWaitMinutes * 60_000 && (
                          <button type="button" onClick={() => noShow(p.bookingId)} disabled={pending} className={small}>No-show</button>
                        )}
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {QUICK_MESSAGES.driver.map((t) => (
                          <button key={t} type="button" onClick={() => quick(p.bookingId, t)} disabled={pending}
                            className="rounded-full border border-line bg-page px-3 py-1 text-xs text-muted disabled:opacity-50">{t}</button>
                        ))}
                      </div>
                    </Card>
                  );
                })}
              </ul>
            </div>
          );
        })}
        {passengers.length === 0 && <p className="mt-2 text-muted">No confirmed passengers.</p>}
      </div>
    </section>
  );
}
