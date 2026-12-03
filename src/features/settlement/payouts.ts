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
const STILL_PENDING = "The bank transfer is still processing.";

/**
 * Pays a driver's whole positive available balance (≥ minKobo) to their verified bank account.
 * start_payout claims the money under a driver lock (one pending payout per driver), the provider transfer runs
 * outside the DB transaction, then finish_payout settles it. Every attempt uses a fresh transfer_ref; a failed payout is
 * never re-finished. If the provider call throws, the payout stays 'pending' (money stays in transit) and
 * redrivePendingPayouts retries it after asking the provider whether it landed.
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

export type Bank = { bank_code: string; bank_account_number: string; bank_account_name: string };

export type PayoutClaim = Claim;
type Claim = { payoutId: string; driverId: string; amount: number; transferRef: string; bank: Bank };

/**
 * Sends a claimed payout to the provider (idempotent per transferRef) and settles it with finish_payout.
 * If anything throws, the payout stays 'pending' and redrivePendingPayouts retries it with the same ref.
 */
async function driveTransfer(deps: PayoutDeps, p: Claim, now: Date): Promise<PayoutOutcome> {
  const r = await deps.payments.transfer({
    amountKobo: p.amount,
    bankCode: p.bank.bank_code,
    accountNumber: p.bank.bank_account_number,
    accountName: p.bank.bank_account_name,
    transferRef: p.transferRef,
  });
  // Outcome unknown: the payout stays pending (money in transit) until the stale re-drive asks lookupTransfer.
  if (r.status === "pending") return { ok: false, message: STILL_PENDING };
  try {
    return await settleTransfer(deps, p, r.status === "success", r.reason, now);
  } catch (e) {
    if (!(e instanceof Error && /NOT_PENDING/.test(e.message))) throw e;
    // A webhook settled this payout while the transfer call was in flight: report what it recorded.
    const { data } = await deps.db.from("payouts").select("status").eq("id", p.payoutId).maybeSingle();
    return data?.status === "paid" ? { ok: true } : { ok: false, message: "Transfer failed" };
  }
}

/** finish_payout, then tells the driver. */
export async function settleTransfer(
  deps: PayoutDeps,
  p: Claim,
  ok: boolean,
  reason: string | undefined,
  now: Date,
): Promise<PayoutOutcome> {
  const { error: fe } = await deps.db.rpc("finish_payout", {
    p_payout: p.payoutId,
    p_ok: ok,
    p_reason: ok ? null : (reason ?? "Transfer failed"),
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
    return { ok: false, message: reason ?? "Transfer failed" };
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

/**
 * Paystack failed or reversed a payout we recorded as paid: reverse_payout puts the money back in driver_available
 * (once: it locks the row and only reverses a 'paid' payout) and marks it 'reversed', so the next payout run pays it
 * again with a new transfer_ref, unless this is the 2nd reversal in 7 days to the same bank details, which blocks
 * automatic payouts until the bank details change or an admin retries. Only the call that reversed it tells the
 * driver. Returns whether this call reversed it.
 */
export async function reversePayout(
  deps: Pick<PayoutDeps, "db" | "notifier">,
  p: { payoutId: string; driverId: string; amount: number },
  reason: string | undefined,
  now: Date,
): Promise<boolean> {
  const { data, error } = await deps.db.rpc("reverse_payout", {
    p_payout: p.payoutId,
    p_reason: reason ?? "Transfer reversed",
    p_now: now.toISOString(),
  });
  if (error) throw new Error(error.message);
  if (data !== "reversed" && data !== "blocked") return false;
  try {
    // The reversal that blocks automatic payouts (2nd in 7 days) asks the driver to fix their bank details, once.
    await notify(deps, p.driverId, data === "blocked"
      ? {
          kind: "payout_failed",
          title: "Check your bank details",
          body: "We couldn't pay into your bank account. Please check your bank details in your profile.",
          url: "/driver/apply#bank",
        }
      : {
          kind: "payout_failed",
          title: "Payout not completed",
          body: `Your payout of ${formatNaira(p.amount)} couldn't be completed. It's back in your balance.`,
          url: "/drive/earnings",
        });
  } catch (e) {
    console.error("payout reversal notification failed:", e);
  }
  return true;
}

/**
 * Re-drives one claimed stale payout. The provider is asked first whether the earlier transfer landed: success or failed
 * is settled without a new call; pending leaves the payout for later; only not_found re-sends, with the same
 * transfer_ref, and a re-send that does not succeed uses an attempt. A lookup that throws uses none.
 */
async function redriveTransfer(deps: PayoutDeps, p: Claim, now: Date): Promise<PayoutOutcome> {
  const found = await deps.payments.lookupTransfer(p.transferRef);
  switch (found.status) {
    case "success":
      return settleTransfer(deps, p, true, undefined, now);
    case "failed":
      return settleTransfer(deps, p, false, found.reason, now);
    case "pending":
      return { ok: false, message: STILL_PENDING };
    case "not_found": {
      let r: PayoutOutcome;
      try {
        r = await driveTransfer(deps, p, now);
      } catch (e) {
        await countFailedResend(deps, p, now);
        throw e;
      }
      // Still unknown after the re-send: that try counts. (A provider failure settles the payout as failed instead.)
      if (!r.ok && r.message === STILL_PENDING) await countFailedResend(deps, p, now);
      return r;
    }
  }
}

async function countFailedResend(deps: PayoutDeps, p: Claim, now: Date): Promise<void> {
  const { data: status, error } = await deps.db.rpc("fail_payout_attempt", { p_payout: p.payoutId, p_now: now.toISOString() });
  if (error) throw new Error(error.message);
  if (status === "failed_final") console.error("payout gave up after its last attempt; staff must resolve", p.transferRef);
}

/**
 * Re-drives pending payouts idle for staleMinutes × 2^attempts, with the original transfer_ref. Returns payouts that
 * completed. A payout whose 5th re-send fails becomes failed_final (money stays in transit) for staff to resolve; a
 * lookup that throws (provider unreachable) uses no attempt.
 */
export async function redrivePendingPayouts(deps: PayoutDeps, now: Date, staleMinutes: number): Promise<number> {
  const { data, error } = await deps.db.rpc("claim_stale_payouts", {
    p_now: now.toISOString(),
    p_stale_minutes: staleMinutes,
  });
  if (error) throw new Error(error.message);
  let n = 0;
  for (const row of (data ?? []) as Array<{ payout_id: string; driver_id: string; amount_kobo: number; transfer_ref: string; bank_code: string | null; bank_account_number: string | null; bank_account_name: string | null }>) {
    const claim = { payoutId: row.payout_id, driverId: row.driver_id, amount: Number(row.amount_kobo), transferRef: row.transfer_ref };
    try {
      if (!row.bank_code || !row.bank_account_number || !row.bank_account_name) {
        // Nothing can ever be sent: count it so the row reaches staff instead of being asked about forever.
        await countFailedResend(deps, { ...claim, bank: { bank_code: "", bank_account_number: "", bank_account_name: "" } }, now);
        throw new Error("stored bank details missing");
      }
      const bank: Bank = { bank_code: row.bank_code, bank_account_number: row.bank_account_number, bank_account_name: row.bank_account_name };
      const r = await redriveTransfer(deps, { ...claim, bank }, now);
      if (r.ok) n++;
    } catch (e) {
      if (e instanceof Error && /NOT_PENDING/.test(e.message)) continue;
      console.error("payout re-drive failed for", row.transfer_ref, e);
    }
  }
  return n;
}

/**
 * Admin retry: starts a NEW payout (new ref) for that driver. Allowed when the driver's latest payout failed, or when
 * bouncing payouts blocked automatic payouts (the retry clears that block).
 */
export async function retryPayout(
  deps: PayoutDeps,
  driverId: string,
): Promise<PayoutOutcome> {
  const now = (deps.now ?? (() => new Date()))();
  const { data: last, error } = await deps.db
    .from("payouts")
    .select("status")
    .eq("driver_id", driverId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const { data: bouncing, error: be } = await deps.db.rpc("payout_bounce_blocked", {
    p_driver: driverId,
    p_now: now.toISOString(),
  });
  if (be) throw new Error(be.message);
  if (!last || (last.status !== "failed" && bouncing !== true))
    return { ok: false, message: "That payout can't be retried." };
  if (bouncing === true) {
    // Staff checked the bank details: earlier reversals stop counting and automatic payouts resume.
    const { error: ce } = await deps.db.rpc("clear_payout_bounce", { p_driver: driverId, p_now: now.toISOString() });
    if (ce) throw new Error(ce.message);
  }
  const { data: pol, error: pe } = await deps.db
    .from("policy_settings")
    .select("payout_min_kobo")
    .eq("id", 1)
    .single();
  if (pe) throw new Error(pe.message);
  return payoutDriver(deps, driverId, Number(pol.payout_min_kobo));
}
