'use client';

import Link from 'next/link';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui';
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
      <Button variant="danger" full onClick={() => setOpen(true)}>Emergency</Button>
      <p className="mt-1.5 text-center text-xs text-muted">
        {contactCount > 0
          ? 'Alerts your emergency contacts and our safety team with your location'
          : 'Alerts our safety team'}
      </p>
      {open && (
        <div role="dialog" aria-label="Emergency" className="mt-3 space-y-2 rounded-2xl border-2 border-danger bg-white p-4">
          <Button href="tel:112" variant="outline" full>Call 112</Button>
          <Button href="tel:767" variant="outline" full>Call 767</Button>
          <Button variant="danger" full disabled={pending} onClick={alertNow}>
            Alert my contacts and SeatShare
          </Button>
          {contactCount === 0 && (
            <p className="text-sm">
              You have no emergency contacts, so no one will be texted. <Link href="/profile/emergency-contacts" className="font-semibold text-brand underline">Add contacts</Link>
            </p>
          )}
          {note && <p role="status" className="text-sm">{note}</p>}
          <button type="button" onClick={() => setOpen(false)} className="text-sm font-semibold text-brand underline">Close</button>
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
      <Button variant="outline" full onClick={share} disabled={pending}>Share live trip</Button>
      {note && <p role="status" className="mt-1 break-all text-sm">{note}</p>}
    </div>
  );
}
