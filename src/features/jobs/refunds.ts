import { randomUUID } from "node:crypto";
import { notify } from "@/features/notify/notify";
import { formatNaira } from "@/lib/money";
import type { Job, JobDeps } from "./run";

/**
 * A pending refund or payout idle this long is re-driven with its original ref, after asking the provider whether the
 * earlier attempt landed. After 5 attempts the row becomes failed_final and /admin/money shows it to staff.
 */
export const STALE_PENDING_MINUTES = 10;

export type RefundClaim = Claim;
type Claim = { refundRef: string; paymentId: string; amount: number; reference: string; passengerId: string };

/**
 * Sends a claimed refund to the provider and finalises it. Returns the kobo refunded (0 on provider failure).
 * An unknown outcome ('pending') leaves the claim pending: the stale re-drive asks lookupRefund before any re-send.
 */
async function driveRefund(deps: JobDeps, c: Claim): Promise<number> {
  const r = await deps.payments.refund({
    reference: c.reference,
    amountKobo: c.amount,
    refundRef: c.refundRef,
  });
  if (r.status === "pending") return 0;
  try {
    return await finaliseRefund(deps, c, r.status === "success", r.providerRef);
  } catch (e) {
    // A webhook finalised this refund while the refund call was in flight.
    if (e instanceof Error && /NOT_PENDING/.test(e.message)) return 0;
    throw e;
  }
}

/** record_refund, then tells the passenger on success. Returns the kobo refunded (0 on failure). */
export async function finaliseRefund(deps: JobDeps, c: Claim, ok: boolean, providerRef: string | undefined): Promise<number> {
  const { error } = await deps.db.rpc("record_refund", {
    p_refund_ref: c.refundRef,
    p_ok: ok,
    p_provider_ref: providerRef ?? null,
  });
  if (error) throw new Error(error.message);
  if (!ok) return 0;
  try {
    await notify(deps, c.passengerId, {
      kind: "refund_sent",
      title: "Refund sent",
      body: `${formatNaira(c.amount)} refunded to your card. It can take a few days to show.`,
      url: "/bookings",
    });
  } catch (e) {
    console.error("refund_sent notification failed:", e);
  }
  return c.amount;
}

/**
 * The provider failed a refund we recorded as succeeded: reverse_refund puts the amount back in refund_payable (once:
 * it locks the row and only reverses a 'succeeded' refund) and marks it failed, so this job retries it under the cap.
 */
export async function reverseRefund(deps: Pick<JobDeps, "db">, refundRef: string, providerRef: string | undefined): Promise<boolean> {
  const { data, error } = await deps.db.rpc("reverse_refund", { p_refund_ref: refundRef, p_provider_ref: providerRef ?? null });
  if (error) throw new Error(error.message);
  return data === true;
}

async function paymentInfo(deps: JobDeps, paymentId: string) {
  const { data, error } = await deps.db
    .from("payments")
    .select("reference, passenger_id")
    .eq("id", paymentId)
    .single();
  if (error || !data) throw new Error(error?.message ?? "payment missing");
  return { reference: data.reference as string, passengerId: data.passenger_id as string };
}

/**
 * Refunds one payment's whole refund_payable balance. The provider call happens outside any DB transaction, so the
 * claim (start_refund, a locked 'pending' row) comes first and record_refund finalises it. If anything throws after
 * the claim the row stays 'pending' and is re-driven later by redrivePendingRefunds.
 */
export async function refundPayment(deps: JobDeps, paymentId: string, now: Date): Promise<number> {
  const info = await paymentInfo(deps, paymentId);
  const refundRef = `rf_${randomUUID()}`;
  const { data: claimed, error } = await deps.db.rpc("start_refund", {
    p_payment: paymentId,
    p_refund_ref: refundRef,
    p_now: now.toISOString(),
  });
  if (error) throw new Error(error.message);
  const amount = Number(claimed);
  if (amount <= 0) return 0;
  return driveRefund(deps, { refundRef, paymentId, amount, ...info });
}

/**
 * Re-drives one claimed stale refund. The provider is asked first whether the earlier attempt landed: success or failed
 * is recorded without a new call; pending gives the claim's attempt back and leaves the row for later; only not_found
 * re-sends, with the same refund_ref. Returns the kobo refunded.
 */
async function redriveRefund(deps: JobDeps, c: Claim, claimedAt: Date): Promise<number> {
  const found = await deps.payments.lookupRefund({
    reference: c.reference,
    refundRef: c.refundRef,
    amountKobo: c.amount,
    claimedAt,
  });
  switch (found.status) {
    case "success":
      return finaliseRefund(deps, c, true, found.providerRef);
    case "pending": {
      const { error } = await deps.db.rpc("release_refund_attempt", { p_refund_ref: c.refundRef });
      if (error) throw new Error(error.message);
      return 0;
    }
    case "failed": {
      // The claim's attempt was this same failed try: give it back so record_refund counts it once.
      const { error } = await deps.db.rpc("release_refund_attempt", { p_refund_ref: c.refundRef });
      if (error) throw new Error(error.message);
      return finaliseRefund(deps, c, false, found.providerRef);
    }
    case "not_found":
      return driveRefund(deps, c);
  }
}

/** Re-drives pending refunds older than STALE_PENDING_MINUTES. A row that fails its 5th re-drive becomes failed_final. */
async function redrivePendingRefunds(deps: JobDeps, now: Date): Promise<number> {
  const { data, error } = await deps.db.rpc("claim_stale_refunds", {
    p_now: now.toISOString(),
    p_stale_minutes: STALE_PENDING_MINUTES,
  });
  if (error) throw new Error(error.message);
  let n = 0;
  for (const row of (data ?? []) as Array<{ refund_ref: string; payment_id: string; amount_kobo: number; claimed_at: string }>) {
    try {
      const info = await paymentInfo(deps, row.payment_id);
      const done = await redriveRefund(
        deps,
        { refundRef: row.refund_ref, paymentId: row.payment_id, amount: Number(row.amount_kobo), ...info },
        new Date(row.claimed_at),
      );
      if (done > 0) n++;
    } catch (e) {
      console.error("refund re-drive failed for", row.refund_ref, e);
      try {
        const { data: status, error: fe } = await deps.db.rpc("fail_refund_attempt", { p_refund_ref: row.refund_ref });
        if (fe) throw new Error(fe.message);
        if (status === "failed_final") console.error("refund gave up after its last attempt; staff must resolve", row.refund_ref);
      } catch (e2) {
        console.error("refund attempt cap check failed for", row.refund_ref, e2);
      }
    }
  }
  return n;
}

export const refundsJob: Job = {
  name: "refunds",
  async run(deps, now) {
    let n = 0;
    try {
      n += await redrivePendingRefunds(deps, now);
    } catch (e) {
      console.error("refund re-drive failed:", e);
    }
    const { data, error } = await deps.db.rpc("due_refunds", {
      p_now: now.toISOString(),
    });
    if (error) throw new Error(error.message);
    for (const id of (data ?? []) as string[]) {
      try {
        if ((await refundPayment(deps, id, now)) > 0) n++;
      } catch (e) {
        console.error("refund failed for payment", id, e);
      }
    }
    return n;
  },
};
