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
};

type Row = {
  id: string; status: string; pickup_position: number; dropoff_position: number; seat_price_kobo: number; booking_fee_kobo: number;
  trip_instances: { departure_at: string; trip_id: string; trips: { driver_id: string } };
};

/** The passenger's bookings with the given statuses, with driver display name ("Tunde B.") and car. */
export async function listMyBookings(db: SupabaseClient, passengerId: string, statuses: string[]): Promise<MyBooking[]> {
  const { data } = await db
    .from('bookings')
    .select('id, status, pickup_position, dropoff_position, seat_price_kobo, booking_fee_kobo, trip_instances!inner(departure_at, trip_id, trips!inner(driver_id))')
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
        priceKobo: Number(r.seat_price_kobo) + Number(r.booking_fee_kobo),
        status: r.status,
        tripId: r.trip_instances.trip_id,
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
