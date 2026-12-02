import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "@/features/notify/notifier";
import { notify } from "@/features/notify/notify";
import { notifyRemovedDriverPassengers } from "@/features/cancel/notify-removed";
import { assertAdmin, NotAdminError } from "./review";

export type UserAction = "warn" | "pause" | "remove" | "reactivate";
const ACTIONS: readonly UserAction[] = [
  "warn",
  "pause",
  "remove",
  "reactivate",
];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STATUS = {
  pause: "paused",
  remove: "removed",
  reactivate: "active",
} as const;

/**
 * Admin moderation of one user. Verifies admin status itself, refuses acting on yourself, and writes admin_audit_log.
 * `remove` keeps the profile name (it is not anonymised), stops the user's future trips with full refunds and tells the passengers.
 */
export async function setUserStatus(
  deps: { db: SupabaseClient; notifier?: Notifier; now?: () => Date },
  adminId: string,
  userId: string,
  action: UserAction,
  note: string,
): Promise<{ ok: boolean }> {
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
  const { data: target } = await db
    .from("profiles")
    .select("id")
    .eq("id", userId)
    .maybeSingle();
  if (!target) return { ok: false };

  if (action === "warn") {
    if (!deps.notifier) return { ok: false };
    await notify({ db, notifier: deps.notifier }, userId, {
      kind: "warning",
      title: "A warning from SeatShare",
      body: text || "Please follow the SeatShare community rules.",
      url: "/profile",
    });
  } else {
    const { error } = await db
      .from("profiles")
      .update({ status: STATUS[action] })
      .eq("id", userId);
    if (error) return { ok: false };
    if (action === "remove") {
      const { error: stopErr } = await db.rpc("stop_user_trips", {
        p_user: userId,
        p_now: now.toISOString(),
      });
      if (stopErr) return { ok: false };
      if (deps.notifier)
        await notifyRemovedDriverPassengers(db, deps.notifier, userId, now);
    }
  }
  const { error: auditErr } = await db
    .from("admin_audit_log")
    .insert({
      admin_id: adminId,
      action: `user_${action}`,
      target_id: userId,
      details: { note: text },
    });
  return { ok: !auditErr };
}
