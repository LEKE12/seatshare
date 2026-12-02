import type { SupabaseClient } from "@supabase/supabase-js";
import { maskText, type Result } from "./ratings";

export const REPORT_REASONS = [
  "safety",
  "harassment",
  "off_app_payment",
  "no_show",
  "fake_profile",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_UNAVAILABLE = "We couldn't file that report.";
export const DETAILS_TOO_LONG = "Keep the details under 1000 characters.";
export const PROBLEM_CLOSED =
  "The problem window has closed — use Report instead.";
export const PROBLEM_ALREADY =
  "You've already reported a problem with this ride.";
export const PROBLEM_NOT_YOURS = "We couldn't find that ride.";
export const PROBLEM_DETAILS = "Tell us briefly what went wrong.";
const UNAVAILABLE = "Something went wrong, please try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Deps = { db: SupabaseClient; now?: () => Date };

/** The reporter must be a participant of the booking or conversation; the other party becomes the reported user. */
export async function fileReport(
  deps: Deps,
  reporterId: string,
  r: {
    bookingId?: string;
    conversationId?: string;
    reason: ReportReason;
    details?: string;
  },
): Promise<Result> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (!REPORT_REASONS.includes(r?.reason))
    return { ok: false, message: REPORT_UNAVAILABLE };
  const details = String(r.details ?? "").trim();
  if (details.length > 1000) return { ok: false, message: DETAILS_TOO_LONG };

  let reported: string | null = null;
  let bookingId: string | null = null;
  let conversationId: string | null = null;
  if (r.bookingId) {
    if (!UUID.test(String(r.bookingId)))
      return { ok: false, message: REPORT_UNAVAILABLE };
    const { data: b } = await db
      .from("bookings")
      .select("id, passenger_id, trip_instances!inner(trips!inner(driver_id))")
      .eq("id", r.bookingId)
      .maybeSingle();
    const inst =
      b &&
      (Array.isArray(b.trip_instances)
        ? b.trip_instances[0]
        : b.trip_instances);
    const trip =
      inst && (Array.isArray(inst.trips) ? inst.trips[0] : inst.trips);
    const driverId = trip?.driver_id as string | undefined;
    if (!b || !driverId) return { ok: false, message: REPORT_UNAVAILABLE };
    if (reporterId === b.passenger_id) reported = driverId;
    else if (reporterId === driverId) reported = b.passenger_id;
    bookingId = b.id;
  } else if (r.conversationId) {
    if (!UUID.test(String(r.conversationId)))
      return { ok: false, message: REPORT_UNAVAILABLE };
    const { data: c } = await db
      .from("conversations")
      .select("id, passenger_id, driver_id")
      .eq("id", r.conversationId)
      .maybeSingle();
    if (!c) return { ok: false, message: REPORT_UNAVAILABLE };
    if (reporterId === c.passenger_id) reported = c.driver_id;
    else if (reporterId === c.driver_id) reported = c.passenger_id;
    conversationId = c.id;
  }
  if (!reported) return { ok: false, message: REPORT_UNAVAILABLE };

  const { error } = await db.from("reports").insert({
    reporter_id: reporterId,
    reported_user_id: reported,
    booking_id: bookingId,
    conversation_id: conversationId,
    reason: r.reason,
    details: maskText(details, 1000) || null,
    created_at: now.toISOString(),
  });
  if (error) return { ok: false, message: UNAVAILABLE };
  return { ok: true };
}

/** Passenger disputes a finished ride: sets disputed_at (release skips it) and files a report. */
export async function reportProblem(
  deps: Deps,
  passengerId: string,
  bookingId: string,
  details: string,
): Promise<Result> {
  const now = (deps.now ?? (() => new Date()))();
  if (!UUID.test(String(bookingId)))
    return { ok: false, message: PROBLEM_NOT_YOURS };
  const text = String(details ?? "").trim();
  if (text.length === 0) return { ok: false, message: PROBLEM_DETAILS };
  if (text.length > 1000) return { ok: false, message: DETAILS_TOO_LONG };
  const { error } = await deps.db.rpc("report_problem", {
    p_passenger: passengerId,
    p_booking: bookingId,
    p_details: maskText(text, 1000),
    p_now: now.toISOString(),
  });
  if (error) {
    if (error.message.includes("WINDOW_CLOSED"))
      return { ok: false, message: PROBLEM_CLOSED };
    if (error.message.includes("ALREADY_REPORTED"))
      return { ok: false, message: PROBLEM_ALREADY };
    if (error.message.includes("NOT_YOURS"))
      return { ok: false, message: PROBLEM_NOT_YOURS };
    return { ok: false, message: UNAVAILABLE };
  }
  return { ok: true };
}
