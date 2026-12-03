'use client';

import { useState, useTransition } from 'react';
import { Button, Card } from '@/components/ui';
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
    <Card as="section" className="mt-4 space-y-3">
      <p className="font-bold">Did you ride with {driverName}?</p>
      <div className="flex gap-2">
        <Button variant="outline" disabled={pending} onClick={() => answer(true)}>Yes</Button>
        <Button variant="outline" disabled={pending} onClick={() => answer(false)}>No</Button>
      </div>
      {error && <p role="alert" className="text-sm text-danger">Something went wrong, please try again.</p>}
    </Card>
  );
}
