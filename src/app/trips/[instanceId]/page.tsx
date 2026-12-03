import { notFound } from 'next/navigation';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { createServerSupabase } from '@/lib/supabase/server';
import { lagosDateLabel, lagosTime } from '@/lib/time/lagos';
import { getInstanceDetail } from '@/features/search/search';
import { openChatAction } from '@/features/chat/actions';
import { formatNaira } from '@/lib/money';
import { busSavingKobo } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { planSubsidy } from '@/features/companies/subsidy-plan';
import { reputationLabel } from '@/features/reviews/format';
import { Avatar, Button, Card, Chip, PageHeader, RouteLine } from '@/components/ui';

export default async function TripPage({
  params, searchParams,
}: { params: Promise<{ instanceId: string }>; searchParams: Promise<{ p?: string; d?: string }> }) {
  const { instanceId } = await params;
  const sp = await searchParams;
  const supabase = await createServerSupabase();
  const viewerId = (await supabase.auth.getUser()).data.user?.id ?? null;
  const db = createAdminSupabase();
  const detail = await getInstanceDetail({ db }, viewerId, instanceId, Number(sp.p), Number(sp.d));
  if (!detail) notFound();

  let verified = false;
  if (viewerId) {
    const { data } = await db.from('profiles').select('verification_status').eq('id', viewerId).maybeSingle();
    verified = data?.verification_status === 'verified';
  }

  const { data: trip } = await db.from('trip_instances').select('departure_at, trips(kind)').eq('id', instanceId).maybeSingle();
  const repeating = (trip?.trips as unknown as { kind: string } | null)?.kind === 'repeating';
  const book = (period: string) => `/checkout?i=${instanceId}&p=${detail.pickupPosition}&d=${detail.dropoffPosition}&period=${period}`;

  const r = detail.result;
  // A member's company subsidy for this ride (null when none applies); the saving compares the bus with what they pay.
  const subsidy = viewerId && r.companyName && trip
    ? await planSubsidy(db, viewerId, { tripId: r.tripId, pickupPosition: detail.pickupPosition, dropoffPosition: detail.dropoffPosition },
      [{ instanceId, departureAt: new Date(trip.departure_at), seatPriceKobo: r.seatPriceKobo }], new Date())
    : null;
  const subsidyKobo = subsidy?.amounts[0] ?? 0;
  const total = r.seatPriceKobo - subsidyKobo + r.bookingFeeKobo;
  const saving = subsidyKobo > 0
    ? busSavingKobo(r.segmentM, r.seatPriceKobo - subsidyKobo, r.bookingFeeKobo, await getPricingSettings(db))
    : r.busSavingKobo;
  const barPos = viewerId ? 'bottom-14 md:bottom-0' : 'bottom-0';
  const bar = 'fixed inset-x-0 z-30 border-t border-line bg-white p-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)] ' + barPos;

  return (
    <main className="mx-auto w-full max-w-md p-4 pb-40">
      <PageHeader title="Ride details" back={{ href: '/search', label: 'Back to search' }} />
      <Card>
        <RouteLine
          stops={detail.stops.map((s) => ({
            name: s.name,
            time: lagosTime(s.at),
            role: s.position === detail.pickupPosition ? 'pickup' : s.position === detail.dropoffPosition ? 'dropoff' : undefined,
            dim: s.position < detail.pickupPosition || s.position > detail.dropoffPosition,
          }))}
        />
        <p className="text-xs text-muted">{lagosDateLabel(r.pickupAt)}</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {r.companyName && r.visibility !== 'public' && <Chip tone="brand">{r.companyName} staff</Chip>}
          {r.womenOnly && <Chip tone="women">Women only</Chip>}
          {r.flags.map((f) => <Chip key={f} tone="muted">{f}</Chip>)}
          <Chip tone="muted">{r.bookingMode === 'instant' ? 'Instant booking' : 'Driver approves'}</Chip>
        </div>
      </Card>
      <Card className="mt-3">
        <div className="flex items-center gap-3">
          <Avatar name={r.driverName} photoUrl={r.driverPhotoUrl} size="lg" />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-semibold">
              <span className="break-words">{r.driverName}</span>
              <Chip tone="brand">Verified</Chip>
            </p>
            <p className="text-sm text-muted">{reputationLabel(r.rating)}</p>
            {r.car && <p className="break-words text-sm text-muted">{r.car}</p>}
          </div>
        </div>
        {viewerId && verified && (
          <form action={openChatAction} className="mt-3">
            <input type="hidden" name="trip" value={r.tripId} />
            <Button type="submit" variant="outline" full>Message driver</Button>
          </form>
        )}
      </Card>
      <Card className="mt-3">
        <h2 className="font-bold">Price</h2>
        <dl className="mt-2 space-y-1 text-sm">
          <div className="flex justify-between gap-3"><dt>{formatNaira(r.seatPriceKobo)} per seat</dt><dd className="font-semibold">{formatNaira(r.seatPriceKobo)}</dd></div>
          {subsidy && subsidyKobo > 0 && (
            <div className="flex justify-between gap-3"><dt className="text-accent-ink">{subsidy.companyName} covers</dt><dd className="font-semibold text-accent-ink">−{formatNaira(subsidyKobo)}</dd></div>
          )}
          <div className="flex justify-between gap-3"><dt className="text-muted">Booking fee</dt><dd className="font-semibold">{formatNaira(r.bookingFeeKobo)}</dd></div>
          <div className="flex justify-between gap-3 border-t border-line pt-1 text-base font-bold"><dt>Total per ride</dt><dd>{formatNaira(total)}</dd></div>
        </dl>
        {subsidy?.note && <p className="mt-2 text-sm text-muted">{subsidy.note}</p>}
        {saving !== null && <div className="mt-2"><Chip tone="accent">Save {formatNaira(saving)} vs bus</Chip></div>}
        <p className="mt-2 text-xs text-muted">{r.seatsLeft} seat{r.seatsLeft === 1 ? '' : 's'} left</p>
      </Card>
      {!viewerId ? (
        <div className={bar}><div className="mx-auto max-w-md">
          <Button href={`/login?next=${encodeURIComponent(`/trips/${instanceId}?p=${sp.p}&d=${sp.d}`)}`} full>Log in to book</Button>
        </div></div>
      ) : !verified ? (
        <div className={bar}><div className="mx-auto max-w-md">
          <Button href="/onboarding/verify" full>Verify your identity to book</Button>
        </div></div>
      ) : r.seatsLeft > 0 ? (
        <div className={bar}>
          <div className="mx-auto max-w-md space-y-2">
            <Button href={book('day')} full>Book this ride</Button>
            {repeating && (
              <div className="flex gap-2">
                <Button href={book('week')} variant="outline" className="flex-1">Book 1 week</Button>
                <Button href={book('month')} variant="outline" className="flex-1">Book 1 month</Button>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className={bar}><p className="text-center font-semibold text-muted">This ride is full.</p></div>
      )}
    </main>
  );
}
