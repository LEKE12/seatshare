import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDateLabel, lagosTime } from '@/lib/time/lagos';
import { Button, Card, PageHeader } from '@/components/ui';
import { getPolicySettings } from '@/features/policy/settings';
import { passengerRefundKobo, passengerTier } from '@/features/cancel/rules';
import { cancelBookingAction } from '@/features/cancel/actions';

export const dynamic = 'force-dynamic';

type Row = {
  id: string; payment_id: string; status: string; seat_price_kobo: number; booking_fee_kobo: number; subsidy_kobo: number;
  trip_instances: { departure_at: string; status: string };
};

export default async function CancelBookingPage({
  params, searchParams,
}: { params: Promise<{ id: string }>; searchParams: Promise<{ all?: string }> }) {
  const { userId } = await requireUser();
  const { id } = await params;
  const { all } = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = createAdminSupabase();
  const { data } = await db
    .from('bookings')
    .select('id, payment_id, status, seat_price_kobo, booking_fee_kobo, subsidy_kobo, trip_instances!inner(departure_at, status)')
    .eq('id', id).eq('passenger_id', userId).maybeSingle();
  const booking = data as unknown as Row | null;
  if (!booking) notFound();

  const policy = await getPolicySettings(db);
  const now = new Date();
  const preview = (b: Row) => {
    const dep = new Date(b.trip_instances.departure_at);
    // Refunds are of what the passenger paid (seat − company subsidy).
    const paid = Number(b.seat_price_kobo) - Number(b.subsidy_kobo);
    if (b.status === 'requested') return paid + Number(b.booking_fee_kobo);
    return passengerRefundKobo(paid, passengerTier((dep.getTime() - now.getTime()) / 3_600_000, policy), policy);
  };
  // After departure the booking can't be cancelled (the driver no-show and dispute flows own it).
  const eligible = (b: Row) =>
    ['requested', 'confirmed'].includes(b.status) && b.trip_instances.status === 'scheduled' && new Date(b.trip_instances.departure_at) > now;

  let rows: Row[] = [booking];
  if (all === '1') {
    const { data: rest } = await db
      .from('bookings')
      .select('id, payment_id, status, seat_price_kobo, booking_fee_kobo, subsidy_kobo, trip_instances!inner(departure_at, status)')
      .eq('payment_id', booking.payment_id).eq('passenger_id', userId);
    rows = ((rest ?? []) as unknown as Row[]).filter((b) => new Date(b.trip_instances.departure_at) > now);
  }
  rows = rows.filter(eligible);
  const when = new Date(booking.trip_instances.departure_at);
  const total = rows.reduce((a, b) => a + preview(b), 0);

  return (
    <main className="mx-auto w-full max-w-md p-4">
      <PageHeader title={all === '1' ? 'Cancel all remaining rides' : 'Cancel this ride'} back={{ href: '/bookings', label: 'My bookings' }} />
      {rows.length === 0 ? (
        <Card><p className="text-muted">This booking can&apos;t be cancelled.</p></Card>
      ) : (
        <>
          <Card>
            <p className="text-muted">
              {all === '1' ? `${rows.length} rides, starting ${lagosDateLabel(when)} ${lagosTime(when)}.` : `${lagosDateLabel(when)} ${lagosTime(when)}.`}
            </p>
            <p className="mt-2 text-lg font-bold">You will get {formatNaira(total)} back.</p>
            <p className="mt-2 text-sm text-muted">
              Cancel at least {policy.passengerFullRefundHours} hours before departure for the full seat price back, at least{' '}
              {policy.passengerHalfRefundHours} hour for {policy.passengerHalfRefundPct}%.{booking.status === 'requested' ? '' : ' The booking fee is not refunded.'}
            </p>
          </Card>
          <form action={cancelBookingAction} className="mt-4">
            <input type="hidden" name="booking" value={booking.id} />
            <input type="hidden" name="payment" value={booking.payment_id} />
            {all === '1' && <input type="hidden" name="all" value="1" />}
            <Button type="submit" variant="danger" full>Yes, cancel</Button>
          </form>
          <div className="mt-3"><Button href="/bookings" variant="outline" full>Keep my booking</Button></div>
        </>
      )}
    </main>
  );
}
