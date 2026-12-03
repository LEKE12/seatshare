import Link from 'next/link';
import { Avatar, Button, Card, EmptyState, PageHeader } from '@/components/ui';
import { notFound } from 'next/navigation';
import { requireVerified } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { lagosDateLabel, lagosTime } from '@/lib/time/lagos';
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
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title={trip.stops.map((s) => s.name).join(' → ')} back={{ href: '/drive', label: 'Your trips' }} />
      {sp.cancelled === '1' && <p role="status" className="mb-3 text-sm font-semibold text-brand">Departure cancelled. Passengers are being refunded.</p>}
      {messageForCode(sp.e) && <p role="alert" className="mb-3 text-sm font-semibold text-danger">{messageForCode(sp.e)}</p>}
      {trip.kind === 'repeating' && trip.status === 'active' && (
        <form action={stopTripAction} className="mb-4">
          <input type="hidden" name="trip" value={trip.id} />
          <Button type="submit" variant="outline" className="!border-danger !text-danger" full>Stop this trip</Button>
          <p className="mt-1 text-xs text-muted">Cancels every upcoming day. Late cancellations count as strikes.</p>
        </form>
      )}
      {rateable.length > 0 && (
        <Card as="section" className="mb-4">
          <h2 className="font-bold">Rate your passengers</h2>
          <ul className="mt-2 space-y-1">
            {rateable.map((p) => (
              <li key={p.bookingId}>
                <Link href={`/rate/${p.bookingId}`} className="font-semibold text-brand">Rate {p.name}</Link>
                <span className="text-sm text-muted"> · {lagosDateLabel(p.departureAt)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {trip.instances.length === 0 && <EmptyState title="No departures">No departures in the next 14 days.</EmptyState>}
      <ul className="space-y-3">
        {trip.instances.map((i) => (
          <Card as="li" key={i.id}>
            <p className="font-bold">{lagosDateLabel(i.departureAt)} {lagosTime(i.departureAt)}</p>
            <p className="mt-1 text-sm text-muted">
              {i.booked} of {i.seatsOffered} seats booked{i.held > 0 ? ` · ${i.held} held` : ''}
            </p>
            {i.passengers.length > 0 && (
              <ul className="mt-3 space-y-2">
                {i.passengers.map((p) => (
                  <li key={p.bookingId} className="rounded-xl bg-page p-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={p.name} size="sm" />
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-semibold">{p.name}</p>
                        <p className="break-words text-sm text-muted">{p.pickupName} → {p.dropoffName}</p>
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm font-semibold text-brand">
                      {p.conversationId && (
                        <Link href={`/messages/${p.conversationId}`}>Open conversation</Link>
                      )}
                      <form action={openDriverChatAction}>
                        <input type="hidden" name="booking" value={p.bookingId} />
                        <button type="submit" className="font-semibold text-brand">Message</button>
                      </form>
                    </div>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 space-y-2">
              <Button href={`/drive/trips/${trip.id}/run?i=${i.id}`} full>Run this trip</Button>
              <form action={cancelInstanceAction}>
                <input type="hidden" name="trip" value={trip.id} />
                <input type="hidden" name="instance" value={i.id} />
                <Button type="submit" variant="outline" className="!border-danger !text-danger" full>Cancel this day</Button>
              </form>
            </div>
          </Card>
        ))}
      </ul>
    </main>
  );
}
