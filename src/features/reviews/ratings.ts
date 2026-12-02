import type { SupabaseClient } from "@supabase/supabase-js";
import { maskMessage } from "@/features/chat/mask";

export const DRIVER_TAGS = [
  "On time",
  "Safe driving",
  "Clean car",
  "Friendly",
  "Late",
  "Unsafe driving",
  "Rude",
] as const;
export const PASSENGER_TAGS = [
  "On time",
  "Polite",
  "Late",
  "Rude",
  "No-show",
] as const;

export const ALREADY_RATED = "You've already rated this ride.";
export const RATING_CLOSED = "The rating window has closed.";
export const NOT_RATABLE = "This ride can't be rated.";
export const BAD_TAGS = "Choose tags from the list.";
export const BAD_STARS = "Choose 1 to 5 stars.";
export const COMMENT_TOO_LONG = "Keep your comment under 500 characters.";
const UNAVAILABLE = "Something went wrong, please try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Deps = { db: SupabaseClient; now?: () => Date };
export type Result = { ok: true } | { ok: false; message: string };

/** Hides contact details (shared with reports) and keeps the stored text within `max` characters. */
export function maskText(text: string | undefined, max: number): string {
  return maskMessage(String(text ?? "").trim()).body.slice(0, max);
}

const CODES: Array<[string, string]> = [
  ["ALREADY_RATED", ALREADY_RATED],
  ["WINDOW_CLOSED", RATING_CLOSED],
  ["BAD_TAGS", BAD_TAGS],
  ["BAD_STARS", BAD_STARS],
  ["NOT_PARTICIPANT", NOT_RATABLE],
  ["NOT_RATABLE", NOT_RATABLE],
];

export async function rateBooking(
  deps: Deps,
  raterId: string,
  bookingId: string,
  r: { stars: number; comment?: string; tags: string[] },
): Promise<Result> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (!UUID.test(String(bookingId))) return { ok: false, message: NOT_RATABLE };
  if (!Number.isInteger(r?.stars) || r.stars < 1 || r.stars > 5)
    return { ok: false, message: BAD_STARS };
  const tags = Array.isArray(r.tags) ? r.tags.map(String) : [];
  const comment = String(r.comment ?? "").trim();
  if (comment.length > 500) return { ok: false, message: COMMENT_TOO_LONG };

  // Role first, so the tag list is the rater's own.
  const { data: b } = await db
    .from("bookings")
    .select("passenger_id, trip_instances!inner(trips!inner(driver_id))")
    .eq("id", bookingId)
    .maybeSingle();
  if (!b) return { ok: false, message: NOT_RATABLE };
  const inst = Array.isArray(b.trip_instances)
    ? b.trip_instances[0]
    : b.trip_instances;
  const trip = Array.isArray(inst?.trips) ? inst.trips[0] : inst?.trips;
  const driverId = trip?.driver_id as string | undefined;
  const allowed: readonly string[] =
    raterId === b.passenger_id
      ? DRIVER_TAGS
      : raterId === driverId
        ? PASSENGER_TAGS
        : [];
  if (allowed.length === 0) return { ok: false, message: NOT_RATABLE };
  if (!tags.every((t) => allowed.includes(t)))
    return { ok: false, message: BAD_TAGS };

  const { error } = await db.rpc("rate_booking", {
    p_rater: raterId,
    p_booking: bookingId,
    p_stars: r.stars,
    p_comment: maskText(comment, 500),
    p_tags: [...new Set(tags)],
    p_now: now.toISOString(),
  });
  if (error) {
    const hit = CODES.find(([code]) => error.message.includes(code));
    return { ok: false, message: hit ? hit[1] : UNAVAILABLE };
  }
  return { ok: true };
}
