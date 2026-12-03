import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "./notifier";

export type NotifyKind =
  | "booking_confirmed"
  | "request_received"
  | "request_approved"
  | "request_declined"
  | "request_expired"
  | "trip_cancelled"
  | "booking_cancelled"
  | "trip_started"
  | "driver_at_pickup"
  | "reminder"
  | "refund_sent"
  | "payout_sent"
  | "payout_failed"
  | "strike"
  | "account_paused"
  | "rate_trip"
  | "ride_check"
  | "warning"
  | "dispute_resolved"
  | "emergency"
  | "company_billing";

/** Records an in-app notification, pushes it, and (opts.sms) texts the user's phone when they have a real one. */
export async function notify(
  deps: { db: SupabaseClient; notifier: Notifier },
  userId: string,
  n: { kind: NotifyKind; title: string; body: string; url?: string },
  opts: { sms?: boolean } = {},
): Promise<void> {
  const { db, notifier } = deps;
  const { error } = await db.from("notifications").insert({
    user_id: userId,
    kind: n.kind,
    title: n.title,
    body: n.body,
    url: n.url ?? null,
  });
  if (error) throw new Error(`notify: ${error.message}`);
  await notifier.push(userId, n.title, n.body, n.url);
  if (!opts.sms) return;
  const { data } = await db
    .from("profiles")
    .select("phone")
    .eq("id", userId)
    .maybeSingle();
  const phone = data?.phone;
  if (!phone || phone.startsWith("removed-")) return;
  await notifier.sms(phone, `${n.title}: ${n.body}`);
}
