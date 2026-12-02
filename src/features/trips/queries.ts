import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';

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
};

export async function listDriverTrips(db: SupabaseClient, driverId: string, now: Date = new Date()): Promise<DriverTripSummary[]> {
  const { data, error } = await db
    .from('trips')
    .select('*, trip_stops(position, name), trip_instances(departure_at, status)')
    .eq('driver_id', driverId)
    .order('created_at', { ascending: false });
  if (error) throw new Error(`list trips: ${error.message}`);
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
    };
  });
}
