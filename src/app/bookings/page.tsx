import Link from 'next/link';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { listConfirmedBookings, type MyBooking } from '@/features/booking/my-bookings';

function List({ items }: { items: MyBooking[] }) {
  if (items.length === 0) return <p className="mt-2 text-gray-600">None.</p>;
  return (
    <ul className="mt-2 space-y-3">
      {items.map((b) => (
        <li key={b.id} className="rounded border p-3">
          <p className="font-medium">{lagosDate(b.pickupAt)} {lagosTime(b.pickupAt)}</p>
          <p>{b.pickupName} → {b.dropoffName}</p>
          <p className="text-sm text-gray-700">{b.driverName} · {b.car} · {formatNaira(b.priceKobo)}</p>
          <Link href={`/messages?booking=${b.id}`} className="mt-1 inline-block text-sm underline">Message driver</Link>
        </li>
      ))}
    </ul>
  );
}

export default async function BookingsPage() {
  const { userId } = await requireUser();
  const { upcoming, past } = await listConfirmedBookings(createAdminSupabase(), userId);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">My bookings</h1>
      <h2 className="mt-4 text-lg font-medium">Upcoming</h2>
      <List items={upcoming} />
      <h2 className="mt-6 text-lg font-medium">Past</h2>
      <List items={past} />
    </main>
  );
}
