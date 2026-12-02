import { randomUUID } from "node:crypto";
import { notify } from "@/features/notify/notify";
import { formatNaira } from "@/lib/money";
import type { Job, JobDeps } from "./run";

/**
 * Refunds one payment's whole refund_payable balance. The provider call happens outside any DB transaction, so the
 * claim (start_refund, a locked 'pending' row) comes first and record_refund finalises it. Returns the kobo refunded
 * (0 when nothing was done or the provider failed).
 */
export async function refundPayment(
  deps: JobDeps,
  paymentId: string,
  now: Date,
): Promise<number> {
  const { db, payments } = deps;
  const refundRef = `rf_${randomUUID()}`;
  const { data: claimed, error } = await db.rpc("start_refund", {
    p_payment: paymentId,
    p_refund_ref: refundRef,
    p_now: now.toISOString(),
  });
  if (error) throw new Error(error.message);
  const amount = Number(claimed);
  if (amount <= 0) return 0;
  const { data: pay, error: pe } = await db
    .from("payments")
    .select("reference, passenger_id")
    .eq("id", paymentId)
    .single();
  if (pe || !pay) throw new Error(pe?.message ?? "payment missing");
  // If the provider call throws, the refund stays 'pending' (blocking a second claim) rather than risking a double refund.
  const r = await payments.refund({
    reference: pay.reference as string,
    amountKobo: amount,
    refundRef,
  });
  const ok = r.status === "success";
  const { error: re } = await db.rpc("record_refund", {
    p_refund_ref: refundRef,
    p_ok: ok,
    p_provider_ref: r.providerRef ?? null,
  });
  if (re) throw new Error(re.message);
  if (!ok) return 0;
  try {
    await notify(deps, pay.passenger_id as string, {
      kind: "refund_sent",
      title: "Refund sent",
      body: `${formatNaira(amount)} refunded to your card. It can take a few days to show.`,
      url: "/bookings",
    });
  } catch (e) {
    console.error("refund_sent notification failed:", e);
  }
  return amount;
}

export const refundsJob: Job = {
  name: "refunds",
  async run(deps, now) {
    const { data, error } = await deps.db.rpc("due_refunds", {
      p_now: now.toISOString(),
    });
    if (error) throw new Error(error.message);
    let n = 0;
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
