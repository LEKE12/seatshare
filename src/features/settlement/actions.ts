"use server";

import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getNotifier } from "@/features/notify/get-notifier";
import { getPaymentProvider } from "@/features/booking/payments/get-provider";
import { retryPayout } from "./payouts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Admin "Retry" on a failed payout: starts a new payout for that driver and records it in the audit log. */
export async function retryPayoutAction(formData: FormData): Promise<void> {
  const { userId } = await requireAdmin();
  const driverId = String(formData.get("driver") ?? "");
  if (!UUID.test(driverId)) redirect("/admin/money?e=1");
  const db = createAdminSupabase();
  let ok = false;
  try {
    const r = await retryPayout(
      { db, payments: getPaymentProvider(db), notifier: getNotifier(db) },
      driverId,
    );
    ok = r.ok;
  } catch (e) {
    console.error("payout retry failed:", e);
  }
  const { error } = await db
    .from("admin_audit_log")
    .insert({
      admin_id: userId,
      action: "payout_retry",
      target_id: driverId,
      details: { ok },
    });
  if (error) console.error("payout_retry audit failed:", error.message);
  redirect(ok ? "/admin/money?retried=1" : "/admin/money?e=1");
}
