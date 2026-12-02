import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "@/features/notify/notifier";
import { notify } from "@/features/notify/notify";

export type DisputeOutcome = "release" | "refund_seat" | "refund_all";
export const DISPUTE_OUTCOMES: readonly DisputeOutcome[] = [
  "release",
  "refund_seat",
  "refund_all",
];
export const DISPUTE_UNAVAILABLE = "This dispute can't be resolved.";

const BODY: Record<DisputeOutcome, string> = {
  release: "We reviewed your report and the ride stands.",
  refund_seat: "We reviewed your report and refunded your seat price.",
  refund_all:
    "We reviewed your report and refunded your seat price and booking fee.",
};

/** Admin resolves a disputed ride. All money moves in the resolve_dispute SQL function (one balanced transaction). */
export async function resolveDispute(
  deps: { db: SupabaseClient; notifier?: Notifier; now?: () => Date },
  adminId: string,
  bookingId: string,
  outcome: DisputeOutcome,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (!DISPUTE_OUTCOMES.includes(outcome))
    return { ok: false, message: DISPUTE_UNAVAILABLE };
  const { error } = await db.rpc("resolve_dispute", {
    p_booking: bookingId,
    p_admin: adminId,
    p_outcome: outcome,
    p_now: now.toISOString(),
  });
  if (error) return { ok: false, message: DISPUTE_UNAVAILABLE };
  if (deps.notifier) {
    try {
      const { data: b } = await db
        .from("bookings")
        .select("passenger_id")
        .eq("id", bookingId)
        .single();
      if (b) {
        await notify({ db, notifier: deps.notifier }, b.passenger_id, {
          kind: "dispute_resolved",
          title: "Your report was reviewed",
          body: BODY[outcome],
          url: `/rides/${bookingId}`,
        });
      }
    } catch (e) {
      console.error("dispute notification failed:", e);
    }
  }
  return { ok: true };
}
