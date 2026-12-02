import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { messageForCode } from '@/features/cancel/messages';
import { openDriverChatAction } from '@/features/tripday/actions';
import { cancelInstanceAction, stopTripAction } from '@/features/cancel/actions';
import { getDriverTripDetail } from '@/features/trips/queries';
import { listRateablePassengers } from '@/features/reviews/queries';

export const dynamic = 'force-dynamic';

export default async function DriverTripPage({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ cancelled?: string; e?: string }> }) {
  const sp = await searchParams;
  const { userId } = await requireVerified();
  const { id } = await params;
  const trip = await getDriverTripDetail(createAdminSupabase(), userId, id);
  if (!trip) notFound();
  const rateable = await listRateablePassengers(createAdminSupabase(), userId, id, new Date());

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <Link href="/drive" className="text-sm underline">Your trips</Link>
      <h1 className="mt-2 text-2xl font-semibold">{trip.stops.map((s) => s.name).join(' → ')}</h1>
      {sp.cancelled === '1' && <p role="status" className="mt-2 text-green-700">Departure cancelled. Passengers are being refunded.</p>}
      {messageForCode(sp.e) && <p role="alert" className="mt-2 text-red-700">{messageForCode(sp.e)}</p>}
      {trip.kind === 'repeating' && trip.status === 'active' && (
        <form action={stopTripAction} className="mt-3">
          <input type="hidden" name="trip" value={trip.id} />
          <button type="submit" className="text-sm underline">Stop this trip</button>
          <p className="text-xs text-gray-600">Cancels every upcoming day. Late cancellations count as strikes.</p>
        </form>
      )}
      {rateable.length > 0 && (
        <section className="mt-4 rounded border border-gray-200 p-4">
          <h2 className="font-medium">Rate your passengers</h2>
          <ul className="mt-2 space-y-1">
            {rateable.map((p) => (
              <li key={p.bookingId}>
                <Link href={`/rate/${p.bookingId}`} className="underline">Rate {p.name}</Link>
                <span className="text-sm text-gray-600"> · {lagosDate(p.departureAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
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
                    <form action={openDriverChatAction}>
                      <input type="hidden" name="booking" value={p.bookingId} />
                      <button type="submit" className="text-sm underline">Message</button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <Link href={`/drive/trips/${trip.id}/run?i=${i.id}`} className="mt-2 block text-sm underline">Run this trip</Link>
            <form action={cancelInstanceAction} className="mt-2">
              <input type="hidden" name="trip" value={trip.id} />
              <input type="hidden" name="instance" value={i.id} />
              <button type="submit" className="text-sm underline">Cancel this day</button>
            </form>
          </li>
        ))}
      </ul>
    </main>
  );
}
