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
      (b.status === "completed" || b.status === "not_boarded") &&
      b.released_at === null &&
      b.disputed_at === null &&
      b.dispute_resolved_at === null &&
      now.getTime() <= ended + policy.problemWindowMinutes * 60_000,
    disputed: b.disputed_at !== null,
  };
}
