import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "@/features/notify/notifier";
import { notify } from "@/features/notify/notify";
import {
  notifyDriverGonePassengers,
  notifyRemovedDriverPassengers,
  type DriverGoneRefund,
} from "@/features/cancel/notify-removed";
import { assertAdmin, NotAdminError } from "./review";

export type UserAction = "warn" | "pause" | "remove" | "reactivate";
const ACTIONS: readonly UserAction[] = [
  "warn",
  "pause",
  "remove",
  "reactivate",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ADMIN_TARGET = "Admins can't be changed here.";

/**
 * Admin moderation of one user. The status change, trip stop (remove) and admin_audit_log row happen in one SQL transaction
 * (set_user_status), which also refuses self and admin targets. Notifications follow, best effort.
 * `pause` cancels the user's scheduled departures with live bookings (full refunds) and tells those passengers.
 * `remove` keeps the profile name, clears is_admin, stops future trips with full refunds and tells the passengers.
 */
export async function setUserStatus(
  deps: { db: SupabaseClient; notifier?: Notifier; now?: () => Date },
  adminId: string,
  userId: string,
  action: UserAction,
  note: string,
): Promise<{ ok: boolean; message?: string }> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  try {
    await assertAdmin(db as never, adminId);
  } catch (e) {
    if (e instanceof NotAdminError) return { ok: false };
    throw e;
  }
  if (
    !ACTIONS.includes(action) ||
    !UUID.test(String(userId)) ||
    adminId === userId
  )
    return { ok: false };
  const text = String(note ?? "")
    .trim()
    .slice(0, 500);
  if (action === "warn" && !deps.notifier) return { ok: false };

  const { data, error } = await db.rpc("set_user_status", {
    p_admin: adminId,
    p_user: userId,
    p_action: action,
    p_note: text,
    p_now: now.toISOString(),
  });
  if (error)
    return error.message.includes("TARGET_ADMIN")
      ? { ok: false, message: ADMIN_TARGET }
      : { ok: false };

  try {
    if (action === "warn" && deps.notifier) {
      await notify({ db, notifier: deps.notifier }, userId, {
        kind: "warning",
        title: "A warning from SeatShare",
        body: text || "Please follow the SeatShare community rules.",
        url: "/profile",
      });
    } else if (action === "pause" && deps.notifier) {
      const cancelled = ((data as { cancelled?: Array<{ refunds: DriverGoneRefund[] }> } | null)?.cancelled ?? []);
      await notifyDriverGonePassengers(db, deps.notifier, cancelled.flatMap((c) => c.refunds));
    } else if (action === "remove" && deps.notifier) {
      await notifyRemovedDriverPassengers(db, deps.notifier, userId, now);
    }
  } catch (e) {
    console.error("moderation notification failed:", e);
  }
  return { ok: true };
}
