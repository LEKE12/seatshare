import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { rateAction } from '@/features/reviews/actions';
import { messageForCode } from '@/features/reviews/messages';
import { DRIVER_TAGS, PASSENGER_TAGS } from '@/features/reviews/ratings';

export const dynamic = 'force-dynamic';

export default async function RatePage({
  params, searchParams,
}: { params: Promise<{ bookingId: string }>; searchParams: Promise<{ done?: string; e?: string }> }) {
  const { userId } = await requireUser();
  const { bookingId } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) notFound();
  const db = createAdminSupabase();
  const { data: b } = await db
    .from('bookings')
    .select('id, passenger_id, trip_instances!inner(trips!inner(driver_id))')
    .eq('id', bookingId).maybeSingle();
  const inst = b && (Array.isArray(b.trip_instances) ? b.trip_instances[0] : b.trip_instances);
  const trip = inst && (Array.isArray(inst.trips) ? inst.trips[0] : inst.trips);
  const driverId = trip?.driver_id as string | undefined;
  if (!b || (userId !== b.passenger_id && userId !== driverId)) notFound();
  const asPassenger = userId === b.passenger_id;
  const otherId = asPassenger ? driverId! : b.passenger_id;
  const { data: other } = await db.from('profiles').select('first_name, last_name').eq('id', otherId).maybeSingle();
  const name = [other?.first_name, (other?.last_name ?? '').trim().charAt(0).toUpperCase() && `${(other?.last_name ?? '').trim().charAt(0).toUpperCase()}.`]
    .filter(Boolean).join(' ');
  const tags = asPassenger ? DRIVER_TAGS : PASSENGER_TAGS;
  const error = messageForCode(sp.e);
  return (
    <main className="mx-auto w-full max-w-md p-6">
      <Link href={asPassenger ? '/bookings' : '/drive'} className="text-sm underline">Back</Link>
      <h1 className="mt-2 text-2xl font-semibold">Rate {name}</h1>
      {sp.done && <p role="status" className="mt-2 text-green-700">Thanks for rating.</p>}
      {error && <p role="alert" className="mt-2 text-red-700">{error}</p>}
      {!sp.done && (
        <form action={rateAction} className="mt-4 space-y-4">
          <input type="hidden" name="booking" value={bookingId} />
          <fieldset>
            <legend className="font-medium">Stars</legend>
            <div className="mt-1 flex gap-3">
              {[1, 2, 3, 4, 5].map((n) => (
                <label key={n} className="flex items-center gap-1">
                  <input type="radio" name="stars" value={n} required /> {n}
                </label>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend className="font-medium">What stood out?</legend>
            <div className="mt-1 flex flex-wrap gap-3">
              {tags.map((t) => (
                <label key={t} className="flex items-center gap-1">
                  <input type="checkbox" name="tags" value={t} /> {t}
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="comment" className="font-medium">Comment (optional)</label>
            <textarea id="comment" name="comment" maxLength={500} rows={3} className="mt-1 w-full rounded border p-2" />
          </div>
          <button type="submit" className="w-full rounded bg-black p-3 text-white">Submit rating</button>
        </form>
      )}
    </main>
  );
}
