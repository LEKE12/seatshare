import { randomUUID } from "node:crypto";
import { notify } from "@/features/notify/notify";
import { formatNaira } from "@/lib/money";
import type { Job, JobDeps } from "./run";

/** A pending refund or payout idle this long is re-driven with its original ref (the provider is idempotent per ref). */
export const STALE_PENDING_MINUTES = 10;

/** Sends a claimed refund to the provider and finalises it. Returns the kobo refunded (0 on provider failure). */
async function driveRefund(
  deps: JobDeps,
  c: { refundRef: string; paymentId: string; amount: number; reference: string; passengerId: string },
): Promise<number> {
  const r = await deps.payments.refund({
    reference: c.reference,
    amountKobo: c.amount,
    refundRef: c.refundRef,
  });
  const ok = r.status === "success";
  const { error } = await deps.db.rpc("record_refund", {
    p_refund_ref: c.refundRef,
    p_ok: ok,
    p_provider_ref: r.providerRef ?? null,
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

/** Re-drives pending refunds older than STALE_PENDING_MINUTES with the same refund_ref. */
async function redrivePendingRefunds(deps: JobDeps, now: Date): Promise<number> {
  const { data, error } = await deps.db.rpc("claim_stale_refunds", {
    p_now: now.toISOString(),
    p_stale_minutes: STALE_PENDING_MINUTES,
  });
  if (error) throw new Error(error.message);
  let n = 0;
  for (const row of (data ?? []) as Array<{ refund_ref: string; payment_id: string; amount_kobo: number }>) {
    try {
      const info = await paymentInfo(deps, row.payment_id);
      const done = await driveRefund(deps, {
        refundRef: row.refund_ref,
        paymentId: row.payment_id,
        amount: Number(row.amount_kobo),
        ...info,
      });
      if (done > 0) n++;
    } catch (e) {
      console.error("refund re-drive failed for", row.refund_ref, e);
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
