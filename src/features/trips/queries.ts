import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getMembership } from '@/features/companies/queries';
import { displayName } from '@/features/chat/chat';

const NOT_APPROVED = 'Only approved drivers can post trips.';

export async function canPostTrips(
  db: SupabaseClient,
  userId: string,
): Promise<{ ok: true; vehicleSeats: number; gender: 'male' | 'female' } | { ok: false; message: string }> {
  const [{ data: p }, { data: a }] = await Promise.all([
    db.from('profiles').select('gender, verification_status, status').eq('id', userId).maybeSingle(),
    db.from('driver_applications').select('status, seats').eq('user_id', userId).maybeSingle(),
  ]);
  if (
    p?.verification_status !== 'verified' || p.status !== 'active' || !p.gender ||
    a?.status !== 'approved' || !a.seats
  ) {
    return { ok: false, message: NOT_APPROVED };
  }
  return { ok: true, vehicleSeats: a.seats, gender: p.gender };
}

export type DriverTripSummary = {
  id: string;
  kind: 'one_off' | 'repeating';
  departureTime: string;
  oneOffDate: string | null;
  daysOfWeek: number[];
  startDate: string | null;
  endDate: string | null;
  seatsOffered: number;
  ratePerKmKobo: number;
  womenOnly: boolean;
  status: 'active' | 'stopped';
  stops: Array<{ position: number; name: string }>;
  nextDepartureAt: string | null;
  /** A group or both trip whose driver is no longer in the trip's company. */
  companyPaused: boolean;
};

export async function listDriverTrips(db: SupabaseClient, driverId: string, now: Date = new Date()): Promise<DriverTripSummary[]> {
  const { data, error } = await db
    .from('trips')
    .select('*, trip_stops(position, name), trip_instances(departure_at, status)')
    .eq('driver_id', driverId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(`list trips: ${error.message}`);
  const membership = (data ?? []).some((t) => t.visibility !== 'public') ? await getMembership(db, driverId) : null;
  return (data ?? []).map((t) => {
    const next = (t.trip_instances as Array<{ departure_at: string; status: string }>)
      .filter((i) => i.status === 'scheduled' && new Date(i.departure_at).getTime() > now.getTime())
      .map((i) => new Date(i.departure_at).toISOString())
      .sort()[0];
    return {
      id: t.id,
      kind: t.kind,
      departureTime: String(t.departure_time).slice(0, 5),
      oneOffDate: t.one_off_date,
      daysOfWeek: t.days_of_week ?? [],
      startDate: t.start_date,
      endDate: t.end_date,
      seatsOffered: t.seats_offered,
      ratePerKmKobo: t.rate_per_km_kobo,
      womenOnly: t.women_only,
      status: t.status,
      stops: [...(t.trip_stops as Array<{ position: number; name: string }>)].sort((x, y) => x.position - y.position),
      nextDepartureAt: next ?? null,
      companyPaused: t.status === 'active' && t.visibility !== 'public' && membership?.companyId !== t.company_id,
    };
  });
}

export type DriverTripPassenger = {
  bookingId: string;
  name: string;
  pickupName: string;
  dropoffName: string;
  conversationId: string | null;
};
export type DriverTripInstance = {
  id: string;
  departureAt: Date;
  seatsOffered: number;
  booked: number;
  held: number;
  passengers: DriverTripPassenger[];
};
export type DriverTripDetail = {
  id: string;
  kind: 'one_off' | 'repeating';
  status: 'active' | 'stopped';
  stops: Array<{ position: number; name: string }>;
  instances: DriverTripInstance[];
};

const UPCOMING_DAYS = 14;

/** The driver's own trip with its upcoming instances; null for anyone else's trip (or a bad id). */
export async function getDriverTripDetail(
  db: SupabaseClient,
  driverId: string,
  tripId: string,
  now: Date = new Date(),
): Promise<DriverTripDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(String(tripId))) return null;
  const { data: trip } = await db
    .from('trips').select('id, driver_id, kind, status, trip_stops(position, name)').eq('id', tripId).maybeSingle();
  if (!trip || trip.driver_id !== driverId) return null;
  const stops = [...(trip.trip_stops as Array<{ position: number; name: string }>)].sort((a, b) => a.position - b.position);

  const until = new Date(now.getTime() + UPCOMING_DAYS * 24 * 3_600_000);
  const { data: insts } = await db
    .from('trip_instances').select('id, departure_at, seats_offered')
    .eq('trip_id', tripId).eq('status', 'scheduled')
    .gt('departure_at', now.toISOString()).lte('departure_at', until.toISOString())
    .order('departure_at');
  const instances = insts ?? [];
  if (instances.length === 0) return { id: trip.id, kind: trip.kind, status: trip.status, stops, instances: [] };

  const { data: bookings } = await db
    .from('bookings')
    .select('id, trip_instance_id, passenger_id, pickup_position, dropoff_position, status, hold_expires_at')
    .in('trip_instance_id', instances.map((i) => i.id))
    .in('status', ['requested', 'confirmed', 'boarded', 'pending_payment']);
  // Same live rule as search: requested/confirmed/boarded, or pending with an unexpired hold.
  const live = (bookings ?? []).filter(
    (b) => b.status !== 'pending_payment' || new Date(b.hold_expires_at).getTime() > now.getTime(),
  );
  const passengerIds = [...new Set(live.filter((b) => b.status === 'confirmed' || b.status === 'boarded').map((b) => b.passenger_id))];
  const [{ data: profiles }, { data: convs }] = passengerIds.length
    ? await Promise.all([
        db.from('profiles').select('id, first_name, last_name').in('id', passengerIds),
        db.from('conversations').select('id, passenger_id').eq('trip_id', tripId).in('passenger_id', passengerIds),
      ])
    : [{ data: [] }, { data: [] }];
  const stopName = (pos: number) => stops.find((s) => s.position === pos)?.name ?? '';

  return {
    id: trip.id,
    kind: trip.kind,
    status: trip.status,
    stops,
    instances: instances.map((i) => {
      const mine = live.filter((b) => b.trip_instance_id === i.id);
      const confirmed = mine.filter((b) => b.status === 'confirmed' || b.status === 'boarded'); // requests and unpaid holds count as held
      return {
        id: i.id,
        departureAt: new Date(i.departure_at),
        seatsOffered: i.seats_offered,
        booked: confirmed.length,
        held: mine.length - confirmed.length,
        passengers: confirmed.map((b) => ({
          bookingId: b.id,
          name: displayName((profiles ?? []).find((p) => p.id === b.passenger_id)),
          pickupName: stopName(b.pickup_position),
          dropoffName: stopName(b.dropoff_position),
          conversationId: (convs ?? []).find((c) => c.passenger_id === b.passenger_id)?.id ?? null,
        })),
      };
    }),
  };
}
