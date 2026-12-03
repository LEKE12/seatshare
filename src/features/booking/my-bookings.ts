import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

export type MyBooking = {
  id: string;
  departureAt: Date;
  pickupAt: Date;
  pickupName: string;
  dropoffName: string;
  driverName: string;
  car: string;
  priceKobo: number;
  status: string;
  tripId: string;
  paymentId: string;
  expiresAt: Date | null;
};

type Row = {
  id: string; payment_id: string; status: string; request_expires_at: string | null; pickup_position: number; dropoff_position: number; seat_price_kobo: number; booking_fee_kobo: number; subsidy_kobo: number;
  trip_instances: { departure_at: string; trip_id: string; trips: { driver_id: string } };
};

/** The passenger's bookings with the given statuses, with driver display name ("Tunde B.") and car. */
export async function listMyBookings(db: SupabaseClient, passengerId: string, statuses: string[]): Promise<MyBooking[]> {
  const { data } = await db
    .from('bookings')
    .select('id, payment_id, status, request_expires_at, pickup_position, dropoff_position, seat_price_kobo, booking_fee_kobo, subsidy_kobo, trip_instances!inner(departure_at, trip_id, trips!inner(driver_id))')
    .eq('passenger_id', passengerId)
    .in('status', statuses);
  const rows = (data ?? []) as unknown as Row[];
  if (rows.length === 0) return [];
  const driverIds = [...new Set(rows.map((r) => r.trip_instances.trips.driver_id))];
  const tripIds = [...new Set(rows.map((r) => r.trip_instances.trip_id))];
  const [{ data: profiles }, { data: apps }, { data: stops }] = await Promise.all([
    db.from('profiles').select('id, first_name, last_name').in('id', driverIds),
    db.from('driver_applications').select('user_id, make, model, colour').in('user_id', driverIds),
    db.from('trip_stops').select('trip_id, position, name, minutes_from_start').in('trip_id', tripIds),
  ]);
  return rows
    .map((r) => {
      const driverId = r.trip_instances.trips.driver_id;
      const p = (profiles ?? []).find((x) => x.id === driverId);
      const a = (apps ?? []).find((x) => x.user_id === driverId);
      const stop = (pos: number) => (stops ?? []).find((s) => s.trip_id === r.trip_instances.trip_id && s.position === pos);
      const pu = stop(r.pickup_position);
      const departureAt = new Date(r.trip_instances.departure_at);
      const initial = (p?.last_name ?? '').trim().charAt(0).toUpperCase();
      return {
        id: r.id,
        departureAt,
        pickupAt: new Date(departureAt.getTime() + (pu?.minutes_from_start ?? 0) * 60_000),
        pickupName: pu?.name ?? '',
        dropoffName: stop(r.dropoff_position)?.name ?? '',
        driverName: `${(p?.first_name ?? '').trim()}${initial ? ` ${initial}.` : ''}`,
        car: a ? `${a.colour} ${a.make} ${a.model}` : '',
        // What the passenger paid: the company's subsidy is not theirs.
        priceKobo: Number(r.seat_price_kobo) - Number(r.subsidy_kobo) + Number(r.booking_fee_kobo),
        status: r.status,
        tripId: r.trip_instances.trip_id,
        paymentId: r.payment_id,
        expiresAt: r.request_expires_at ? new Date(r.request_expires_at) : null,
      };
    })
    .sort((x, y) => x.pickupAt.getTime() - y.pickupAt.getTime());
}

export async function listConfirmedBookings(
  db: SupabaseClient,
  passengerId: string,
  now: Date = new Date(),
): Promise<{ upcoming: MyBooking[]; past: MyBooking[] }> {
  const all = await listMyBookings(db, passengerId, ['confirmed']);
  return {
    upcoming: all.filter((b) => b.departureAt > now),
    past: all.filter((b) => b.departureAt <= now).reverse(),
  };
}

/** The requests of one payment that still wait for the driver (for the page shown right after paying). */
export async function listRequestsOfPayment(db: SupabaseClient, passengerId: string, paymentId: string): Promise<MyBooking[]> {
  return (await listMyBookings(db, passengerId, ['requested'])).filter((b) => b.paymentId === paymentId);
}

/** Requests the driver has not answered yet. */
export async function listWaitingRequests(db: SupabaseClient, passengerId: string, now: Date = new Date()): Promise<MyBooking[]> {
  const all = await listMyBookings(db, passengerId, ['requested']);
  return all.filter((b) => (b.expiresAt === null || b.expiresAt > now) && b.departureAt > now);
}

export type PendingRefunds = {
  /** Bookings whose seat filled up before payment arrived (status refund_due). */
  bookings: MyBooking[];
  /** Captured payments that matched no booking (amount mismatch / paid after failure); amount from the ledger. */
  payments: Array<{ paymentId: string; amountKobo: number; paidAt: Date | null }>;
};

/** Everything the passenger is owed a refund for. */
export async function listPendingRefunds(db: SupabaseClient, passengerId: string): Promise<PendingRefunds> {
  const bookings = await listMyBookings(db, passengerId, ['refund_due']);
  const { data: pays } = await db
    .from('payments')
    .select('id, paid_at')
    .eq('passenger_id', passengerId)
    .eq('status', 'failed')
    .in('failure_reason', ['amount_mismatch', 'paid_after_failure']);
  const ids = (pays ?? []).map((p) => p.id as string);
  if (ids.length === 0) return { bookings, payments: [] };
  const { data: led } = await db
    .from('ledger_entries')
    .select('payment_id, credit_kobo')
    .in('payment_id', ids)
    .eq('account', 'refund_payable')
    .is('booking_id', null);
  const payments = (pays ?? [])
    .map((p) => ({
      paymentId: p.id as string,
      amountKobo: (led ?? []).filter((l) => l.payment_id === p.id).reduce((a, l) => a + Number(l.credit_kobo), 0),
      paidAt: p.paid_at ? new Date(p.paid_at as string) : null,
    }))
    .filter((p) => p.amountKobo > 0);
  return { bookings, payments };
}
