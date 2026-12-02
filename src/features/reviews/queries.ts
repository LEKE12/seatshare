import type { SupabaseClient } from "@supabase/supabase-js";
import { getPolicySettings } from "@/features/policy/settings";

export type RideReviewState = {
  canRate: boolean;
  canReportProblem: boolean;
  disputed: boolean;
};

/** What a passenger may still do about a finished ride: rate it, or report a problem within the problem window. */
export async function getRideReviewState(
  db: SupabaseClient,
  passengerId: string,
  bookingId: string,
  now: Date,
): Promise<RideReviewState> {
  const none = { canRate: false, canReportProblem: false, disputed: false };
  const { data: b } = await db
    .from("bookings")
    .select(
      "passenger_id, status, released_at, disputed_at, dispute_resolved_at, trip_instances!inner(ended_at)",
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (!b || b.passenger_id !== passengerId) return none;
  const inst = (
    Array.isArray(b.trip_instances) ? b.trip_instances[0] : b.trip_instances
  ) as { ended_at: string | null };
  if (!inst?.ended_at) return none;
  const policy = await getPolicySettings(db);
  const ended = new Date(inst.ended_at).getTime();
  const { count } = await db
    .from("ratings")
    .select("id", { count: "exact", head: true })
    .eq("booking_id", bookingId)
    .eq("rater_id", passengerId);
  return {
    canRate:
      b.status === "completed" &&
      (count ?? 0) === 0 &&
      now.getTime() <= ended + policy.ratingWindowDays * 86_400_000,
    canReportProblem:
      (b.status === "completed" ||
        b.status === "not_boarded" ||
        b.status === "no_show") &&
      b.released_at === null &&
      b.disputed_at === null &&
      b.dispute_resolved_at === null &&
      now.getTime() <= ended + policy.problemWindowMinutes * 60_000,
    disputed: b.disputed_at !== null,
  };
}

export type RateablePassenger = {
  bookingId: string;
  name: string;
  instanceId: string;
  departureAt: Date;
};

/** A driver's passengers still to rate for one trip: completed or no_show, inside the rating window, not yet rated by the driver. */
export async function listRateablePassengers(
  db: SupabaseClient,
  driverId: string,
  tripId: string,
  now: Date,
): Promise<RateablePassenger[]> {
  const policy = await getPolicySettings(db);
  const since = new Date(
    now.getTime() - policy.ratingWindowDays * 86_400_000,
  ).toISOString();
  const { data: trip } = await db
    .from("trips")
    .select("id")
    .eq("id", tripId)
    .eq("driver_id", driverId)
    .maybeSingle();
  if (!trip) return [];
  const { data } = await db
    .from("bookings")
    .select(
      "id, passenger_id, status, no_show_at, trip_instances!inner(id, trip_id, departure_at, ended_at)",
    )
    .in("status", ["completed", "no_show"])
    .eq("trip_instances.trip_id", tripId)
    .limit(200);
  const rows = (data ?? []).filter((b) => {
    const i = (
      Array.isArray(b.trip_instances) ? b.trip_instances[0] : b.trip_instances
    ) as { ended_at: string | null };
    const end = i?.ended_at ?? b.no_show_at;
    return end !== null && end >= since;
  });
  if (rows.length === 0) return [];
  const [{ data: rated }, { data: names }] = await Promise.all([
    db
      .from("ratings")
      .select("booking_id")
      .eq("rater_id", driverId)
      .in(
        "booking_id",
        rows.map((r) => r.id),
      ),
    db
      .from("profiles")
      .select("id, first_name, last_name")
      .in("id", [...new Set(rows.map((r) => r.passenger_id))]),
  ]);
  const done = new Set((rated ?? []).map((r) => r.booking_id));
  return rows
    .filter((b) => !done.has(b.id))
    .map((b) => {
      const i = (
        Array.isArray(b.trip_instances) ? b.trip_instances[0] : b.trip_instances
      ) as { id: string; departure_at: string };
      const p = (names ?? []).find((n) => n.id === b.passenger_id);
      const initial = (p?.last_name ?? "").trim().charAt(0).toUpperCase();
      return {
        bookingId: b.id,
        name: initial
          ? `${(p?.first_name ?? "").trim()} ${initial}.`
          : (p?.first_name ?? "").trim(),
        instanceId: i.id,
        departureAt: new Date(i.departure_at),
      };
    })
    .sort((a, b) => b.departureAt.getTime() - a.departureAt.getTime());
}
