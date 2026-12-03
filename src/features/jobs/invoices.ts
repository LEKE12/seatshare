import type { SupabaseClient } from "@supabase/supabase-js";
import { notify } from "@/features/notify/notify";
import type { Notifier } from "@/features/notify/notifier";
import { formatNaira } from "@/lib/money";
import {
  lagosDateLabel,
  lagosMonth,
  lagosMonthStart,
  monthLabel,
  previousMonth,
} from "@/lib/time/lagos";
import type { Job } from "./run";

/** Below this prepaid balance (₦10,000) company admins are warned, at most once per 24 hours. */
export const LOW_BALANCE_KOBO = 1_000_000;

async function companyAdmins(db: SupabaseClient, companyId: string): Promise<string[]> {
  const { data, error } = await db
    .from("company_members")
    .select("user_id")
    .eq("company_id", companyId)
    .eq("status", "active")
    .eq("role", "admin");
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => r.user_id as string);
}

async function notifyAdmins(
  deps: { db: SupabaseClient; notifier: Notifier },
  companyId: string,
  title: string,
  body: string,
): Promise<void> {
  for (const userId of await companyAdmins(deps.db, companyId)) {
    try {
      await notify(deps, userId, { kind: "company_billing", title, body, url: "/company/billing" });
    } catch (e) {
      console.error("company billing notification failed:", e);
    }
  }
}

/**
 * On or after the 1st (Lagos), issues last month's invoice for every active company that existed before that month ended,
 * then tells each company's admins once per invoice (claimed with notified_at, so reruns and overlapping runs notify once).
 * Returns the invoices notified.
 */
export const invoicesJob: Job = {
  name: "invoices",
  async run({ db, notifier }, now) {
    const month = previousMonth(lagosMonth(now));
    const monthEnd = lagosMonthStart(lagosMonth(now));
    const { data: cos, error } = await db
      .from("companies")
      .select("id")
      .eq("status", "active")
      .lt("created_at", monthEnd.toISOString());
    if (error) throw new Error(error.message);
    let notified = 0;
    for (const { id } of cos ?? []) {
      try {
        const { data: invoiceId, error: e } = await db.rpc("issue_invoice", {
          p_company: id,
          p_month: month,
          p_now: now.toISOString(),
        });
        if (e) throw new Error(e.message);
        const { data: claimed, error: ce } = await db
          .from("company_invoices")
          .update({ notified_at: now.toISOString() })
          .eq("id", invoiceId as string)
          .is("notified_at", null)
          .select("total_kobo, amount_due_kobo, due_at");
        if (ce) throw new Error(ce.message);
        const inv = claimed?.[0];
        if (!inv || (Number(inv.total_kobo) === 0 && Number(inv.amount_due_kobo) === 0)) continue;
        const due = Number(inv.amount_due_kobo);
        await notifyAdmins(
          { db, notifier },
          id,
          `Your SeatShare invoice for ${monthLabel(month)} is ready`,
          due > 0
            ? `Amount due ${formatNaira(due)}, by ${lagosDateLabel(new Date(inv.due_at))}.`
            : "Nothing to pay: your balance covered it.",
        );
        notified++;
      } catch (e) {
        console.error("invoice failed for company", id, e);
      }
    }
    return notified;
  },
};

/** Warns the admins of prepaid companies whose available ride balance is below ₦10,000, at most once per 24 hours. */
export const lowBalanceJob: Job = {
  name: "low-balance",
  async run({ db, notifier }, now) {
    const { data, error } = await db.rpc("claim_low_balance_warnings", { p_now: now.toISOString() });
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as { company_id: string; available_kobo: number }[];
    for (const r of rows) {
      try {
        await notifyAdmins(
          { db, notifier },
          r.company_id,
          `Your company ride balance is low (${formatNaira(Math.max(0, Number(r.available_kobo)))} left)`,
          "Top up so your staff keep their ride subsidy.",
        );
      } catch (e) {
        console.error("low-balance warning failed for company", r.company_id, e);
      }
    }
    return rows.length;
  },
};
