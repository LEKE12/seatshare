import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PaymentProvider } from "@/features/booking/payments/provider";
import type { Notifier } from "@/features/notify/notifier";
import { notify } from "@/features/notify/notify";
import { formatNaira } from "@/lib/money";

export type PayoutDeps = {
  db: SupabaseClient;
  payments: PaymentProvider;
  notifier: Notifier;
  now?: () => Date;
};

export type PayoutOutcome = { ok: true } | { ok: false; message: string };

const NOT_PAYABLE = "This driver has nothing payable right now.";

/**
 * Pays a driver's whole positive available balance (≥ minKobo) to their verified bank account.
 * start_payout claims the money under a driver lock (one pending payout per driver), the provider transfer runs
 * outside the DB transaction, then finish_payout settles it. Every attempt uses a fresh transfer_ref; a failed payout is
 * never re-finished. If the provider call throws, the payout stays 'pending' (money stays in transit) for an admin to see.
 */
export async function payoutDriver(
  deps: PayoutDeps,
  driverId: string,
  minKobo: number,
): Promise<PayoutOutcome> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const { data: app, error: ae } = await db
    .from("driver_applications")
    .select(
      "bank_code, bank_account_number, bank_account_name, bank_verified_at",
    )
    .eq("user_id", driverId)
    .maybeSingle();
  if (ae) throw new Error(ae.message);
  if (
    !app ||
    !app.bank_verified_at ||
    !app.bank_code ||
    !app.bank_account_number ||
    !app.bank_account_name
  ) {
    return { ok: false, message: "No verified bank account." };
  }
  const { data: bal, error: be } = await db.rpc("driver_available_balance", {
    p_driver: driverId,
  });
  if (be) throw new Error(be.message);
  const amount = Number(bal);
  if (amount <= 0 || amount < minKobo)
    return { ok: false, message: NOT_PAYABLE };

  const transferRef = `tr_${randomUUID()}`;
  const { data: payoutId, error } = await db.rpc("start_payout", {
    p_driver: driverId,
    p_amount: amount,
    p_ref: transferRef,
    p_now: now.toISOString(),
  });
  if (error) {
    if (/PAYOUT_PENDING|INSUFFICIENT/.test(error.message)) return { ok: false, message: NOT_PAYABLE };
    throw new Error(error.message);
  }
  // Send to the destination stored on the payout row, exactly what a re-drive will use.
  const { data: stored, error: se } = await db
    .from("payouts")
    .select("bank_code, bank_account_number, bank_account_name")
    .eq("id", payoutId as string)
    .single();
  if (se || !stored) throw new Error(se?.message ?? "payout missing");
  return driveTransfer(deps, { payoutId: payoutId as string, driverId, amount, transferRef, bank: stored as Bank }, now);
}

type Bank = { bank_code: string; bank_account_number: string; bank_account_name: string };

/**
 * Sends a claimed payout to the provider (idempotent per transferRef) and settles it with finish_payout.
 * If anything throws, the payout stays 'pending' and redrivePendingPayouts retries it with the same ref.
 */
async function driveTransfer(
  deps: PayoutDeps,
  p: { payoutId: string; driverId: string; amount: number; transferRef: string; bank: Bank },
  now: Date,
): Promise<PayoutOutcome> {
  const r = await deps.payments.transfer({
    amountKobo: p.amount,
    bankCode: p.bank.bank_code,
    accountNumber: p.bank.bank_account_number,
    accountName: p.bank.bank_account_name,
    transferRef: p.transferRef,
  });
  const ok = r.status === "success";
  const { error: fe } = await deps.db.rpc("finish_payout", {
    p_payout: p.payoutId,
    p_ok: ok,
    p_reason: ok ? null : (r.reason ?? "Transfer failed"),
    p_now: now.toISOString(),
  });
  if (fe) throw new Error(fe.message);
  if (!ok) {
    try {
      await notify(deps, p.driverId, {
        kind: "payout_failed",
        title: "Payout failed",
        body: `We couldn't send ${formatNaira(p.amount)} to your bank account. It stays in your balance; check your bank details.`,
        url: "/drive/earnings",
      });
    } catch (e) {
      console.error("payout_failed notification failed:", e);
    }
    return { ok: false, message: r.reason ?? "Transfer failed" };
  }
  try {
    await notify(deps, p.driverId, {
      kind: "payout_sent",
      title: "Payout sent",
      body: `${formatNaira(p.amount)} is on its way to your bank account.`,
      url: "/drive/earnings",
    });
  } catch (e) {
    console.error("payout_sent notification failed:", e);
  }
  return { ok: true };
}

/** Re-drives pending payouts idle for staleMinutes, with the original transfer_ref. Returns payouts that completed. */
export async function redrivePendingPayouts(deps: PayoutDeps, now: Date, staleMinutes: number): Promise<number> {
  const { data, error } = await deps.db.rpc("claim_stale_payouts", {
    p_now: now.toISOString(),
    p_stale_minutes: staleMinutes,
  });
  if (error) throw new Error(error.message);
  let n = 0;
  for (const row of (data ?? []) as Array<{ payout_id: string; driver_id: string; amount_kobo: number; transfer_ref: string; bank_code: string | null; bank_account_number: string | null; bank_account_name: string | null }>) {
    try {
      if (!row.bank_code || !row.bank_account_number || !row.bank_account_name) throw new Error("stored bank details missing");
      const bank: Bank = { bank_code: row.bank_code, bank_account_number: row.bank_account_number, bank_account_name: row.bank_account_name };
      const r = await driveTransfer(
        deps,
        { payoutId: row.payout_id, driverId: row.driver_id, amount: Number(row.amount_kobo), transferRef: row.transfer_ref, bank },
        now,
      );
      if (r.ok) n++;
    } catch (e) {
      console.error("payout re-drive failed for", row.transfer_ref, e);
    }
  }
  return n;
}

/** Admin retry of a failed payout: starts a NEW payout (new ref) for that driver. Refused unless the driver's latest payout failed. */
export async function retryPayout(
  deps: PayoutDeps,
  driverId: string,
): Promise<PayoutOutcome> {
  const { data: last, error } = await deps.db
    .from("payouts")
    .select("status")
    .eq("driver_id", driverId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!last || last.status !== "failed")
    return { ok: false, message: "That payout can't be retried." };
  const { data: pol, error: pe } = await deps.db
    .from("policy_settings")
    .select("payout_min_kobo")
    .eq("id", 1)
    .single();
  if (pe) throw new Error(pe.message);
  return payoutDriver(deps, driverId, Number(pol.payout_min_kobo));
}
