'use client';

import { useEffect, useState, useTransition } from 'react';
import { createBrowserSupabase } from '@/lib/supabase/browser';
import { locationFreshness } from '@/features/tripday/freshness';
import { applyLocation, shouldSubscribe, type LiveState } from '@/features/tripday/live-state';
import { QUICK_MESSAGES } from '@/features/tripday/quick-texts';
import { sendQuickMessageAction } from '@/features/tripday/actions';
import { EmergencySheet, ShareTripButton } from '@/features/safety/emergency-sheet';

type Loc = { lat: number; lng: number; recordedAt: string };

export function Live({
  bookingId, instanceId, bookingStatus, instanceStatus, initial, stops, staleSeconds, contactCount,
}: {
  bookingId: string; instanceId: string; bookingStatus: string; instanceStatus: string; initial: Loc | null;
  stops: Array<{ name: string; lat: number; lng: number }>; staleSeconds: number; contactCount: number;
}) {
  const [state, setState] = useState<LiveState>({ instanceStatus, loc: initial });
  const { loc } = state;
  const inProgress = state.instanceStatus === 'in_progress';
  const subscribe = shouldSubscribe(true, state.instanceStatus);
  const [now, setNow] = useState(() => new Date());
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (!subscribe) return;
    // Same pattern as chat: hand Realtime the user's token so RLS filters the events.
    const supabase = createBrowserSupabase();
    let channel: ReturnType<typeof supabase.channel> | undefined;
    let cancelled = false;
    void (async () => {
      const { data } = await supabase.auth.getSession();
      if (data.session) await supabase.realtime.setAuth(data.session.access_token);
      if (cancelled) return;
      channel = supabase
        .channel(`location:${instanceId}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'instance_locations', filter: `instance_id=eq.${instanceId}` },
          (payload) => {
            const r = payload.new as { lat: number; lng: number; recorded_at: string };
            if (r?.recorded_at) setState((cur) => applyLocation(cur, { lat: r.lat, lng: r.lng, recordedAt: r.recorded_at }));
          },
        )
        .subscribe();
    })();
    return () => {
      cancelled = true;
      if (channel) void supabase.removeChannel(channel);
    };
  }, [instanceId, subscribe]);

  const f = locationFreshness(
    inProgress && loc ? { lat: loc.lat, lng: loc.lng, recordedAt: new Date(loc.recordedAt) } : null,
    stops, now, staleSeconds,
  );

  function quick(text: string) {
    start(async () => {
      const r = await sendQuickMessageAction(bookingId, text);
      setNote(r.ok ? 'Message sent.' : "Couldn't send that message.");
    });
  }

  return (
    <section className="mt-4 space-y-3">
      <p>
        {bookingStatus === 'boarded' ? 'You are on board.'
          : inProgress ? 'The trip has started.'
          : state.instanceStatus === 'completed' ? 'This trip has ended.'
          : 'Booked. The driver has not started yet.'}
      </p>
      <p className={f.state === 'live' ? 'font-medium text-green-700' : 'text-gray-700'}>{f.label}</p>
      <div className="flex flex-wrap gap-2">
        {QUICK_MESSAGES.passenger.map((t) => (
          <button key={t} type="button" disabled={pending} onClick={() => quick(t)} className="rounded border px-2 py-1 text-sm">{t}</button>
        ))}
      </div>
      {note && <p role="status" className="text-sm">{note}</p>}
      <ShareTripButton bookingId={bookingId} />
      <EmergencySheet bookingId={bookingId} contactCount={contactCount} />
    </section>
  );
}
