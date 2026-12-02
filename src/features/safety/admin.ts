import type { SupabaseClient } from "@supabase/supabase-js";
import { assertAdmin, NotAdminError } from "@/features/admin/review";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ALERT_UNAVAILABLE = "This alert can't be resolved.";
export const NOTE_INVALID = "Add a note of at least 3 characters.";

export async function resolveAlert(
  deps: { db: SupabaseClient; now?: () => Date },
  adminId: string,
  alertId: string,
  note: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { db } = deps;
  try {
    await assertAdmin(db, adminId);
  } catch (e) {
    if (e instanceof NotAdminError) return { ok: false, message: ALERT_UNAVAILABLE };
    throw e;
  }
  const trimmed = String(note ?? "").trim();
  if (trimmed.length < 3 || trimmed.length > 500) return { ok: false, message: NOTE_INVALID };
  if (!UUID.test(String(alertId))) return { ok: false, message: ALERT_UNAVAILABLE };
  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await db
    .from("emergency_alerts")
    .update({ status: "resolved", resolved_by: adminId, resolved_at: now.toISOString(), note: trimmed })
    .eq("id", alertId)
    .eq("status", "open")
    .select("id");
  if (error || !data || data.length === 0) return { ok: false, message: ALERT_UNAVAILABLE };
  const { error: auditErr } = await db
    .from("admin_audit_log")
    .insert({ admin_id: adminId, action: "emergency_resolved", target_id: alertId, details: { note: trimmed } });
  if (auditErr) return { ok: false, message: ALERT_UNAVAILABLE };
  return { ok: true };
}
