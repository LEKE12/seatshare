import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { getDriverTripDetail } from '@/features/trips/queries';

export const dynamic = 'force-dynamic';

export default async function DriverTripPage({ params }: { params: Promise<{ id: string }> }) {
  const { userId } = await requireVerified();
  const { id } = await params;
  const trip = await getDriverTripDetail(createAdminSupabase(), userId, id);
  if (!trip) notFound();

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <Link href="/drive" className="text-sm underline">Your trips</Link>
      <h1 className="mt-2 text-2xl font-semibold">{trip.stops.map((s) => s.name).join(' → ')}</h1>
      {trip.instances.length === 0 && <p className="mt-6 text-gray-600">No departures in the next 14 days.</p>}
      <ul className="mt-6 space-y-4">
        {trip.instances.map((i) => (
          <li key={i.id} className="rounded border border-gray-200 p-4">
            <p className="font-medium">{lagosDate(i.departureAt)} {lagosTime(i.departureAt)}</p>
            <p className="text-sm text-gray-700">
              {i.booked} of {i.seatsOffered} seats booked{i.held > 0 ? ` · ${i.held} held` : ''}
            </p>
            {i.passengers.length > 0 && (
              <ul className="mt-2 space-y-2">
                {i.passengers.map((p) => (
                  <li key={p.bookingId}>
                    <p>{p.name}</p>
                    <p className="text-sm text-gray-700">{p.pickupName} → {p.dropoffName}</p>
                    {p.conversationId && (
                      <Link href={`/messages/${p.conversationId}`} className="text-sm underline">Open conversation</Link>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
