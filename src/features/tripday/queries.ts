import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { displayName } from "@/features/chat/chat";
import { getPolicySettings } from "@/features/policy/settings";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StopXY = {
  position: number;
  name: string;
  lat: number;
  lng: number;
  minutes: number;
};

async function stopsOf(db: SupabaseClient, tripId: string): Promise<StopXY[]> {
  const { data } = await db.rpc("trip_stops_xy", { p_trip: tripId });
  return (
    (data ?? []) as Array<{
      stop_position: number;
      stop_name: string;
      lat: number;
      lng: number;
      minutes_from_start: number;
    }>
  ).map((s) => ({
    position: s.stop_position,
    name: s.stop_name,
    lat: s.lat,
    lng: s.lng,
    minutes: s.minutes_from_start,
  }));
}

export type RunView = {
  tripId: string;
  instanceId: string;
  status: string;
  departureAt: Date;
  stops: StopXY[];
  /** Stop position -> ISO time the driver checked in there. */
  arrivals: Record<number, string>;
  noShowWaitMinutes: number;
  passengers: Array<{
    bookingId: string;
    name: string;
    pickupPosition: number;
    dropoffPosition: number;
    status: string;
  }>;
};

/** The driver's trip-day view: the in-progress instance, else the next one still startable. Null for anyone else's trip. */
export async function getRunView(
  db: SupabaseClient,
  driverId: string,
  tripId: string,
  instanceId: string | null,
  now: Date,
): Promise<RunView | null> {
  if (!UUID.test(String(tripId))) return null;
  const { data: trip } = await db
    .from("trips")
    .select("id, driver_id")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip || trip.driver_id !== driverId) return null;
  const policy = await getPolicySettings(db);
  let inst:
    | { id: string; status: string; departure_at: string }
    | null
    | undefined;
  if (instanceId && UUID.test(instanceId)) {
    ({ data: inst } = await db
      .from("trip_instances")
      .select("id, status, departure_at")
      .eq("id", instanceId)
      .eq("trip_id", tripId)
      .maybeSingle());
  } else {
    const { data: running } = await db
      .from("trip_instances")
      .select("id, status, departure_at")
      .eq("trip_id", tripId)
      .eq("status", "in_progress")
      .order("departure_at")
      .limit(1);
    inst = running?.[0];
    if (!inst) {
      const from = new Date(
        now.getTime() - policy.driverNoShowAfterMinutes * 60_000,
      );
      const { data: next } = await db
        .from("trip_instances")
        .select("id, status, departure_at")
        .eq("trip_id", tripId)
        .eq("status", "scheduled")
        .gte("departure_at", from.toISOString())
        .order("departure_at")
        .limit(1);
      inst = next?.[0];
    }
  }
  if (!inst) return null;
  const [stops, { data: arrivals }, { data: bookings }] = await Promise.all([
    stopsOf(db, tripId),
    db
      .from("instance_stop_arrivals")
      .select("position, arrived_at")
      .eq("instance_id", inst.id),
    db
      .from("bookings")
      .select("id, passenger_id, status, pickup_position, dropoff_position")
      .eq("trip_instance_id", inst.id)
      .in("status", ["confirmed", "boarded", "no_show", "completed"]),
  ]);
  const ids = [...new Set((bookings ?? []).map((b) => b.passenger_id))];
  const { data: profiles } = ids.length
    ? await db
        .from("profiles")
        .select("id, first_name, last_name")
        .in("id", ids)
    : { data: [] };
  return {
    tripId,
    instanceId: inst.id,
    status: inst.status,
    departureAt: new Date(inst.departure_at),
    stops,
    arrivals: Object.fromEntries(
      (arrivals ?? []).map((a) => [a.position, a.arrived_at]),
    ),
    noShowWaitMinutes: policy.noShowWaitMinutes,
    passengers: (bookings ?? []).map((b) => ({
      bookingId: b.id,
      name: displayName((profiles ?? []).find((p) => p.id === b.passenger_id)),
      pickupPosition: b.pickup_position,
      dropoffPosition: b.dropoff_position,
      status: b.status,
    })),
  };
}

export type RideView = {
  bookingId: string;
  tripId: string;
  instanceId: string;
  bookingStatus: string;
  instanceStatus: string;
  departureAt: Date;
  pickupName: string;
  dropoffName: string;
  pickupAt: Date;
  driverName: string;
  car: string | null;
  boardingCode: string | null;
  codeFrom: Date;
  stops: Array<{ name: string; lat: number; lng: number }>;
  location: { lat: number; lng: number; recordedAt: Date } | null;
  staleSeconds: number;
};

/** The passenger's trip-day view of their own booking; null for anyone else's. */
export async function getRideView(
  db: SupabaseClient,
  passengerId: string,
  bookingId: string,
  now: Date,
): Promise<RideView | null> {
  if (!UUID.test(String(bookingId))) return null;
  const { data: b } = await db
    .from("bookings")
    .select(
      "id, passenger_id, status, boarding_code, pickup_position, dropoff_position, trip_instance_id, trip_instances!inner(trip_id, status, departure_at, trips!inner(driver_id))",
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (!b || b.passenger_id !== passengerId) return null;
  const inst = b.trip_instances as unknown as {
    trip_id: string;
    status: string;
    departure_at: string;
    trips: { driver_id: string };
  };
  const policy = await getPolicySettings(db);
  const [stops, { data: driver }, { data: app }, { data: loc }] =
    await Promise.all([
      stopsOf(db, inst.trip_id),
      db
        .from("profiles")
        .select("first_name, last_name")
        .eq("id", inst.trips.driver_id)
        .maybeSingle(),
      db
        .from("driver_applications")
        .select("make, model, colour, plate")
        .eq("user_id", inst.trips.driver_id)
        .maybeSingle(),
      db
        .from("instance_locations")
        .select("lat, lng, recorded_at")
        .eq("instance_id", b.trip_instance_id)
        .maybeSingle(),
    ]);
  const departure = new Date(inst.departure_at);
  const codeFrom = new Date(
    departure.getTime() - policy.startWindowMinutes * 60_000,
  );
  const live = b.status === "confirmed" || b.status === "boarded";
  const stopName = (p: number) =>
    stops.find((s) => s.position === p)?.name ?? "";
  const pickup = stops.find((s) => s.position === b.pickup_position);
  return {
    bookingId: b.id,
    tripId: inst.trip_id,
    instanceId: b.trip_instance_id,
    bookingStatus: b.status,
    instanceStatus: inst.status,
    departureAt: departure,
    pickupName: stopName(b.pickup_position),
    dropoffName: stopName(b.dropoff_position),
    pickupAt: new Date(departure.getTime() + (pickup?.minutes ?? 0) * 60_000),
    driverName: displayName(driver ?? undefined),
    car:
      live && app
        ? `${app.colour} ${app.make} ${app.model} · ${app.plate}`
        : null,
    boardingCode: live && now >= codeFrom ? (b.boarding_code ?? null) : null,
    codeFrom,
    stops: stops.map((s) => ({ name: s.name, lat: s.lat, lng: s.lng })),
    location:
      loc && inst.status === "in_progress" && live
        ? { lat: loc.lat, lng: loc.lng, recordedAt: new Date(loc.recorded_at) }
        : null,
    staleSeconds: policy.locationStaleSeconds,
  };
}
