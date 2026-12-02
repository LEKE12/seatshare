import { openChatAction } from '@/features/chat/actions';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { listConfirmedBookings, listPendingRefunds, type MyBooking } from '@/features/booking/my-bookings';

function List({ items }: { items: MyBooking[] }) {
  if (items.length === 0) return <p className="mt-2 text-gray-600">None.</p>;
  return (
    <ul className="mt-2 space-y-3">
      {items.map((b) => (
        <li key={b.id} className="rounded border p-3">
          <p className="font-medium">{lagosDate(b.pickupAt)} {lagosTime(b.pickupAt)}</p>
          <p>{b.pickupName} → {b.dropoffName}</p>
          <p className="text-sm text-gray-700">{b.driverName} · {b.car} · {formatNaira(b.priceKobo)}</p>
          <form action={openChatAction}>
            <input type="hidden" name="trip" value={b.tripId} />
            <button type="submit" className="mt-1 text-sm underline">Message driver</button>
          </form>
        </li>
      ))}
    </ul>
  );
}

export default async function BookingsPage() {
  const { userId } = await requireUser();
  const db = createAdminSupabase();
  const { upcoming, past } = await listConfirmedBookings(db, userId);
  const refunds = await listPendingRefunds(db, userId);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">My bookings</h1>
      <h2 className="mt-4 text-lg font-medium">Upcoming</h2>
      <List items={upcoming} />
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
