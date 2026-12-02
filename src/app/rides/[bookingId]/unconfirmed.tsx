'use client';

import { useState, useTransition } from 'react';
import { answerUnconfirmedAction } from '@/features/tripday/actions';

export function Unconfirmed({ bookingId, driverName }: { bookingId: string; driverName: string }) {
  const [done, setDone] = useState<'yes' | 'no' | null>(null);
  const [error, setError] = useState(false);
  const [pending, start] = useTransition();

  function answer(rode: boolean) {
    start(async () => {
      const r = await answerUnconfirmedAction(bookingId, rode);
      if (r.ok) setDone(rode ? 'yes' : 'no');
      else setError(true);
    });
  }

  if (done === 'yes') return <p role="status" className="mt-4">Thanks, glad you got there.</p>;
  if (done === 'no') return <p role="status" className="mt-4">Thanks. Your payment will be refunded.</p>;
  return (
    <section className="mt-4 space-y-2 rounded border p-4">
      <p className="font-medium">Did you ride with {driverName}?</p>
      <div className="flex gap-2">
        <button type="button" disabled={pending} onClick={() => answer(true)} className="rounded border px-3 py-2">Yes</button>
        <button type="button" disabled={pending} onClick={() => answer(false)} className="rounded border px-3 py-2">No</button>
      </div>
      {error && <p role="alert" className="text-sm text-red-700">Something went wrong, please try again.</p>}
    </section>
  );
}
