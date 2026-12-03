import { Button, Card, PageHeader, fieldClass, labelClass } from '@/components/ui';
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
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title={`Rate ${name}`} back={{ href: asPassenger ? '/bookings' : '/drive', label: 'Back' }} />
      {sp.done && <p role="status" className="mb-3 font-semibold text-brand">Thanks for rating.</p>}
      {error && <p role="alert" className="mb-3 text-danger">{error}</p>}
      {!sp.done && (
        <Card as="section">
          <form action={rateAction} className="space-y-5">
            <input type="hidden" name="booking" value={bookingId} />
            <fieldset>
              <legend className="font-bold">Stars</legend>
              <div className="mt-2 grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <label key={n} className="flex h-12 cursor-pointer items-center justify-center gap-1 rounded-xl border border-line bg-white text-lg font-bold has-[:checked]:border-brand has-[:checked]:bg-brand-soft has-[:checked]:text-brand has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/30">
                    <input type="radio" name="stars" value={n} required className="accent-brand" /> {n}
                  </label>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="font-bold">What stood out?</legend>
              <div className="mt-2 flex flex-wrap gap-2">
                {tags.map((t) => (
                  <label key={t} className="flex cursor-pointer items-center gap-2 rounded-full border border-line bg-white px-3 py-2 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
                    <input type="checkbox" name="tags" value={t} className="accent-brand" /> {t}
                  </label>
                ))}
              </div>
            </fieldset>
            <div>
              <label htmlFor="comment" className={labelClass}>Comment (optional)</label>
              <textarea id="comment" name="comment" maxLength={500} rows={3} className={fieldClass} />
            </div>
            <Button type="submit" full>Submit rating</Button>
          </form>
        </Card>
      )}
    </main>
  );
}
