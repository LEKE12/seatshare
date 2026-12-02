'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { createShareLinkAction, raiseEmergencyAction } from './actions';

/** "Emergency" button opening a sheet: call 112 / 767, or alert contacts and SeatShare. Never needs an active account. */
export function EmergencySheet({ bookingId, instanceId, contactCount }: { bookingId?: string; instanceId?: string; contactCount: number }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function alertNow() {
    const send = (lat?: number, lng?: number) =>
      start(async () => {
        try {
          const r = await raiseEmergencyAction({ bookingId, instanceId, lat, lng });
          setNote(r.contactsAlerted > 0 ? `We alerted ${r.contactsAlerted} of your contacts and SeatShare.` : 'We alerted SeatShare.');
        } catch {
          setNote('Could not send the alert. Call 112 now.');
        }
      });
    if (typeof navigator !== 'undefined' && 'geolocation' in navigator) {
      navigator.geolocation.getCurrentPosition(
        (p) => send(p.coords.latitude, p.coords.longitude),
        () => send(),
        { timeout: 4000 },
      );
    } else send();
  }

  return (
    <div className="mt-4">
      <button type="button" onClick={() => setOpen(true)} className="rounded bg-red-700 px-4 py-2 font-medium text-white">Emergency</button>
      {open && (
        <div role="dialog" aria-label="Emergency" className="mt-2 space-y-2 rounded border-2 border-red-700 p-4">
          <a href="tel:112" className="block rounded border p-3 text-center font-medium">Call 112</a>
          <a href="tel:767" className="block rounded border p-3 text-center font-medium">Call 767</a>
          <button type="button" disabled={pending} onClick={alertNow} className="w-full rounded bg-red-700 p-3 font-medium text-white disabled:opacity-50">
            Alert my contacts and SeatShare
          </button>
          {contactCount === 0 && (
            <p className="text-sm">
              You have no emergency contacts, so no one will be texted. <Link href="/profile/emergency-contacts" className="underline">Add contacts</Link>
            </p>
          )}
          {note && <p role="status" className="text-sm">{note}</p>}
          <button type="button" onClick={() => setOpen(false)} className="text-sm underline">Close</button>
        </div>
      )}
    </div>
  );
}

/** Shares the live trip link with the Web Share sheet, copying it where that is not available. */
export function ShareTripButton({ bookingId }: { bookingId: string }) {
  const [note, setNote] = useState<string | null>(null);
  const [pending, start] = useTransition();
  function share() {
    start(async () => {
      const r = await createShareLinkAction(bookingId);
      if (!r.ok) { setNote(r.message); return; }
      try {
        if (typeof navigator.share === 'function') {
          await navigator.share({ title: 'My SeatShare trip', text: 'Follow my trip live', url: r.url });
          setNote(null);
        } else {
          await navigator.clipboard.writeText(r.url);
          setNote('Link copied.');
        }
      } catch {
        try {
          await navigator.clipboard.writeText(r.url);
          setNote('Link copied.');
        } catch {
          setNote(r.url);
        }
      }
    });
  }
  return (
    <div>
      <button type="button" onClick={share} disabled={pending} className="rounded border px-3 py-2 text-sm disabled:opacity-50">Share live trip</button>
      {note && <p role="status" className="mt-1 break-all text-sm">{note}</p>}
    </div>
  );
}
