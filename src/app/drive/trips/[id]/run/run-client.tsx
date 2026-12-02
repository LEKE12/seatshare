'use client';

import { useEffect, useRef, useState, useSyncExternalStore, useTransition } from 'react';
import {
  boardPassengerAction, sendQuickMessageAction, startTripAction, updateLocationAction,
} from '@/features/tripday/actions';
import { QUICK_MESSAGES } from '@/features/tripday/quick-texts';

type Passenger = { bookingId: string; name: string; pickupPosition: number; dropoffPosition: number; status: string };
type Stop = { position: number; name: string };

const SEND_EVERY_MS = 10_000;

export function RunClient({
  instanceId, status: initialStatus, stops, passengers: initialPassengers,
}: { instanceId: string; status: string; stops: Stop[]; passengers: Passenger[] }) {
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
        setPassengers((cur) => cur.map((p) => (p.name === r.passenger && p.status === 'confirmed' ? { ...p, status: 'boarded' } : p)));
      } else setMessage(r.message);
    });
  }
  function quick(bookingId: string, text: string) {
    startTransition(async () => {
      const r = await sendQuickMessageAction(bookingId, text);
      setMessage(r.ok ? 'Message sent.' : "Couldn't send that message.");
    });
  }

  return (
    <section className="mt-4 space-y-4">
      {message && <p role="status" className="text-sm">{message}</p>}
      {!geoSupported && status === 'in_progress' && <p role="alert" className="text-sm text-amber-700">This browser cannot share your location.</p>}
      {geoNote && <p role="alert" className="text-sm text-amber-700">{geoNote}</p>}
      {status === 'scheduled' && (
        <button type="button" onClick={start} disabled={pending} className="rounded bg-black px-4 py-2 text-white disabled:opacity-50">
          Start trip
        </button>
      )}
      {status === 'in_progress' && (
        <>
          <p className="font-medium">{nextStop ? `Next stop: ${nextStop.name}` : 'No one is waiting at the next stops.'}</p>
          <form onSubmit={board} className="flex gap-2">
            <label className="sr-only" htmlFor="code">Boarding code</label>
            <input id="code" inputMode="numeric" pattern="\d{4}" maxLength={4} value={code}
              onChange={(e) => setCode(e.target.value)} placeholder="4-digit code" className="w-32 rounded border p-2" />
            <button type="submit" disabled={pending || code.length !== 4} className="rounded border px-3 py-2 disabled:opacity-50">Board</button>
          </form>
        </>
      )}
      {status !== 'scheduled' && status !== 'in_progress' && <p className="text-gray-700">This trip is {status.replace('_', ' ')}.</p>}
      <div>
        <h2 className="text-lg font-medium">Passengers by stop</h2>
        {stops.map((s) => {
          const here = passengers.filter((p) => p.pickupPosition === s.position);
          if (here.length === 0) return null;
          return (
            <div key={s.position} className="mt-2">
              <p className="font-medium">{s.name}</p>
              <ul className="space-y-2">
                {here.map((p) => (
                  <li key={p.bookingId} className="rounded border p-2">
                    <p>{p.name} {p.status === 'boarded' ? '· on board' : '· waiting'}</p>
                    <div className="mt-1 flex flex-wrap gap-2">
                      {QUICK_MESSAGES.driver.map((t) => (
                        <button key={t} type="button" onClick={() => quick(p.bookingId, t)} disabled={pending} className="rounded border px-2 py-1 text-xs">{t}</button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {passengers.length === 0 && <p className="text-gray-600">No confirmed passengers.</p>}
      </div>
    </section>
  );
}
