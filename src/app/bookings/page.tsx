import Link from 'next/link';
import { openChatAction } from '@/features/chat/actions';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { messageForCode } from '@/features/cancel/messages';
import { listConfirmedBookings, listPendingRefunds, listWaitingRequests, type MyBooking } from '@/features/booking/my-bookings';

function List({ items, cancellable = false, waiting = false }: { items: MyBooking[]; cancellable?: boolean; waiting?: boolean }) {
  if (items.length === 0) return <p className="mt-2 text-gray-600">None.</p>;
  return (
    <ul className="mt-2 space-y-3">
      {items.map((b) => (
        <li key={b.id} className="rounded border p-3">
          <p className="font-medium">{lagosDate(b.pickupAt)} {lagosTime(b.pickupAt)}</p>
          <p>{b.pickupName} → {b.dropoffName}</p>
          <p className="text-sm text-gray-700">{b.driverName} · {b.car} · {formatNaira(b.priceKobo)}</p>
          {waiting && b.expiresAt && (
            <p className="text-sm text-amber-700">Waiting for the driver to accept — expires {lagosTime(b.expiresAt)}</p>
          )}
          <Link href={`/rides/${b.id}`} className="mt-1 block text-sm underline">Trip day view</Link>
          <form action={openChatAction}>
            <input type="hidden" name="trip" value={b.tripId} />
            <button type="submit" className="mt-1 text-sm underline">Message driver</button>
          </form>
          {cancellable && (
            <p className="mt-1 text-sm">
              <Link href={`/bookings/${b.id}/cancel`} className="underline">Cancel</Link>
              {items.filter((o) => o.paymentId === b.paymentId).length > 1 && (
                <>
                  {' · '}
                  <Link href={`/bookings/${b.id}/cancel?all=1`} className="underline">Cancel all remaining</Link>
                </>
              )}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

export default async function BookingsPage({ searchParams }: { searchParams: Promise<{ cancelled?: string; e?: string }> }) {
  const sp = await searchParams;
  const { userId } = await requireUser();
  const db = createAdminSupabase();
  const { upcoming, past } = await listConfirmedBookings(db, userId);
  const refunds = await listPendingRefunds(db, userId);
  const waiting = await listWaitingRequests(db, userId);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">My bookings</h1>
      {sp.cancelled === '1' && <p role="status" className="mt-2 text-green-700">Booking cancelled. Any refund is on its way.</p>}
      {messageForCode(sp.e) && <p role="alert" className="mt-2 text-red-700">{messageForCode(sp.e)}</p>}
      {waiting.length > 0 && (
        <section aria-labelledby="waiting-heading">
          <h2 id="waiting-heading" className="mt-4 text-lg font-medium">Waiting for the driver</h2>
          <List items={waiting} cancellable waiting />
        </section>
      )}
      <h2 className="mt-4 text-lg font-medium">Upcoming</h2>
      <List items={upcoming} cancellable />
      <h2 className="mt-6 text-lg font-medium">Past</h2>
      <List items={past} />
      {(refunds.bookings.length > 0 || refunds.payments.length > 0) && (
        <section aria-labelledby="refunds-heading">
          <h2 id="refunds-heading" className="mt-6 text-lg font-medium">Refunds pending</h2>
          <ul className="mt-2 space-y-3">
            {refunds.bookings.map((b) => (
              <li key={b.id} className="rounded border p-3">
                <p className="font-medium">{lagosDate(b.pickupAt)} {lagosTime(b.pickupAt)}</p>
                <p>{b.pickupName} → {b.dropoffName}</p>
                <p className="text-sm text-gray-700">{formatNaira(b.priceKobo)} will be refunded</p>
              </li>
            ))}
            {refunds.payments.map((p) => (
              <li key={p.paymentId} className="rounded border p-3">
                <p className="font-medium">{p.paidAt ? `${lagosDate(p.paidAt)} ${lagosTime(p.paidAt)}` : 'Payment'}</p>
                <p className="text-sm text-gray-700">Payment that did not match a booking: {formatNaira(p.amountKobo)} will be refunded</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  );
}
