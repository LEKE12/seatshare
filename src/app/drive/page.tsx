import Link from 'next/link';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { messageForCode } from '@/features/cancel/messages';
import { canPostTrips, listDriverTrips } from '@/features/trips/queries';

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default async function DrivePage({ searchParams }: { searchParams: Promise<{ posted?: string; stopped?: string; e?: string }> }) {
  const { userId } = await requireVerified();
  const sp = await searchParams;
  const db = createAdminSupabase();
  const can = await canPostTrips(db, userId);
  if (!can.ok) {
    return (
      <main className="mx-auto w-full max-w-md p-6">
        <h1 className="text-2xl font-semibold">Drive</h1>
        <p className="mt-3 text-gray-700">{can.message}</p>
        <Link href="/driver/apply" className="mt-4 block rounded bg-black p-3 text-center text-white">Become a driver</Link>
      </main>
    );
  }
  const trips = await listDriverTrips(db, userId);

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <h1 className="text-2xl font-semibold">Your trips</h1>
      {sp.posted === '1' && <p role="status" className="mt-2 text-green-700">Trip posted.</p>}
      {sp.stopped === '1' && <p role="status" className="mt-2 text-green-700">Trip stopped. Upcoming departures were cancelled.</p>}
      {messageForCode(sp.e) && <p role="alert" className="mt-2 text-red-700">{messageForCode(sp.e)}</p>}
      <Link href="/drive/new" className="mt-4 block rounded bg-black p-3 text-center text-white">Post a trip</Link>
      <Link href="/drive/requests" className="mt-2 block rounded border border-black p-3 text-center">Seat requests</Link>
      {trips.length === 0 && <p className="mt-6 text-gray-600">You have not posted any trips yet.</p>}
      <ul className="mt-6 space-y-4">
        {trips.map((t) => (
          <li key={t.id} className="rounded border border-gray-200 p-4">
            <Link href={`/drive/trips/${t.id}`} className="font-medium underline">{t.stops.map((s) => s.name).join(' → ')}</Link>
            <p className="mt-1 text-sm text-gray-700">
              {t.departureTime} ·{' '}
              {t.kind === 'one_off' ? t.oneOffDate : t.daysOfWeek.map((d) => DAY_NAMES[d - 1]).join(', ')}
            </p>
            <p className="text-sm text-gray-700">
              {t.seatsOffered} seats · {formatNaira(t.ratePerKmKobo)}/km{t.womenOnly ? ' · Women only' : ''}
              {t.status === 'stopped' ? ' · Stopped' : ''}
            </p>
            <p className="text-sm text-gray-500">
              {t.nextDepartureAt
                ? `Next departure: ${lagosDate(new Date(t.nextDepartureAt))} ${lagosTime(new Date(t.nextDepartureAt))}`
                : 'No upcoming departures'}
            </p>
          </li>
        ))}
      </ul>
    </main>
  );
}
