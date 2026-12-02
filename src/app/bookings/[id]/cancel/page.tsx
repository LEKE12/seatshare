import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { formatNaira } from '@/lib/money';
import { lagosDate, lagosTime } from '@/lib/time/lagos';
import { getPolicySettings } from '@/features/policy/settings';
import { passengerRefundKobo, passengerTier } from '@/features/cancel/rules';
import { cancelBookingAction } from '@/features/cancel/actions';

export const dynamic = 'force-dynamic';

type Row = {
  id: string; payment_id: string; status: string; seat_price_kobo: number; booking_fee_kobo: number;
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
    .select('id, payment_id, status, seat_price_kobo, booking_fee_kobo, trip_instances!inner(departure_at, status)')
    .eq('id', id).eq('passenger_id', userId).maybeSingle();
  const booking = data as unknown as Row | null;
  if (!booking) notFound();

  const policy = await getPolicySettings(db);
  const now = new Date();
  const preview = (b: Row) => {
    const dep = new Date(b.trip_instances.departure_at);
    if (b.status === 'requested') return Number(b.seat_price_kobo) + Number(b.booking_fee_kobo);
    return passengerRefundKobo(Number(b.seat_price_kobo), passengerTier((dep.getTime() - now.getTime()) / 3_600_000, policy), policy);
  };
  // After departure the booking can't be cancelled (the driver no-show and dispute flows own it).
  const eligible = (b: Row) =>
    ['requested', 'confirmed'].includes(b.status) && b.trip_instances.status === 'scheduled' && new Date(b.trip_instances.departure_at) > now;

  let rows: Row[] = [booking];
  if (all === '1') {
    const { data: rest } = await db
      .from('bookings')
      .select('id, payment_id, status, seat_price_kobo, booking_fee_kobo, trip_instances!inner(departure_at, status)')
      .eq('payment_id', booking.payment_id).eq('passenger_id', userId);
    rows = ((rest ?? []) as unknown as Row[]).filter((b) => new Date(b.trip_instances.departure_at) > now);
  }
  rows = rows.filter(eligible);
  const when = new Date(booking.trip_instances.departure_at);
  const total = rows.reduce((a, b) => a + preview(b), 0);

  return (
    <main className="mx-auto w-full max-w-md p-6">
      <Link href="/bookings" className="text-sm underline">My bookings</Link>
      <h1 className="mt-2 text-2xl font-semibold">{all === '1' ? 'Cancel all remaining rides' : 'Cancel this ride'}</h1>
      {rows.length === 0 ? (
        <p className="mt-4 text-gray-700">This booking can&apos;t be cancelled.</p>
      ) : (
        <>
          <p className="mt-4 text-gray-700">
            {all === '1' ? `${rows.length} rides, starting ${lagosDate(when)} ${lagosTime(when)}.` : `${lagosDate(when)} ${lagosTime(when)}.`}
          </p>
          <p className="mt-2 font-medium">You will get {formatNaira(total)} back.</p>
          <p className="mt-1 text-sm text-gray-600">
            Cancel at least {policy.passengerFullRefundHours} hours before departure for the full seat price back, at least{' '}
            {policy.passengerHalfRefundHours} hour for {policy.passengerHalfRefundPct}%.{booking.status === 'requested' ? '' : ' The booking fee is not refunded.'}
          </p>
          <form action={cancelBookingAction} className="mt-4">
            <input type="hidden" name="booking" value={booking.id} />
            <input type="hidden" name="payment" value={booking.payment_id} />
            {all === '1' && <input type="hidden" name="all" value="1" />}
            <button type="submit" className="w-full rounded bg-black p-3 text-white">Yes, cancel</button>
          </form>
          <Link href="/bookings" className="mt-3 block text-center text-sm underline">Keep my booking</Link>
        </>
      )}
    </main>
  );
}
