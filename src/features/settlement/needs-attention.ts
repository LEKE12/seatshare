import type { SupabaseClient } from "@supabase/supabase-js";

export type AttentionItem = {
  /** payout_bounce: automatic payouts stopped after 2 reversals in 7 days; an admin Retry resumes them. */
  kind: "refund" | "payout" | "payout_bounce";
  id: string;
  /** Passenger (refund) or driver (payout), as "First L.". */
  name: string;
  amountKobo: number;
  /** Our idempotency reference: refund_ref or transfer_ref. */
  reference: string;
  /** Refunds only: the original payment reference, which the provider knows the refund by. */
  paymentReference?: string;
  /** Attempts (refund, payout) or reversals in the last 7 days (payout_bounce). */
  attempts: number;
  createdAt: string;
  /** payout_bounce only: the driver to retry. */
  driverId?: string;
  /**
   * Refund or payout still pending with the provider WAITING_DAYS after its first claim (Paystack has not finished it,
   * e.g. a refund in `needs-attention`). Not given up: the jobs keep asking, and nothing is re-sent.
   */
  waiting?: boolean;
};

/** A refund or payout still pending this long after its first claim is shown to staff. */
export const WAITING_HOURS = 48;

function shortName(p: { first_name: string | null; last_name: string | null } | undefined): string {
  const first = (p?.first_name ?? "").trim();
  const initial = (p?.last_name ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first || "Unknown";
}

/**
 * Refunds and payouts the jobs gave up on (failed_final, after 5 attempts), refunds and payouts still waiting on the
 * provider more than 48 hours after their first claim, and drivers whose payouts keep bouncing (2 reversals in 7
 * days), newest first. Staff check each one with the provider: a refund is still owed to the
 * passenger, a failed_final payout's money is still in transfers_in_transit, a bouncing driver's money is back in their
 * balance until their bank details are fixed or an admin retries.
 */
export async function listNeedsAttention(db: SupabaseClient, limit = 100, now: Date = new Date()): Promise<AttentionItem[]> {
  const waitingSince = new Date(now.getTime() - WAITING_HOURS * 3600_000).toISOString();
  // failed_final rows, plus pending rows whose first claim (created_at) is over 48 h old.
  const stuck = `status.eq.failed_final,and(status.eq.pending,created_at.lte.${waitingSince})`;
  const [refunds, payouts, bounced] = await Promise.all([
    db
      .from("refunds")
      .select("id, refund_ref, amount_kobo, attempts, status, created_at, payments!inner(reference, passenger_id)")
      .or(stuck)
      .order("created_at", { ascending: false })
      .limit(limit),
    db
      .from("payouts")
      .select("id, transfer_ref, driver_id, amount_kobo, attempts, status, created_at")
      .or(stuck)
      .order("created_at", { ascending: false })
      .limit(limit),
    db.rpc("bounced_payout_drivers", { p_now: now.toISOString() }),
  ]);
  if (refunds.error) throw new Error(refunds.error.message);
  if (payouts.error) throw new Error(payouts.error.message);
  if (bounced.error) throw new Error(bounced.error.message);
  type Bounce = { driver_id: string; payout_id: string; transfer_ref: string; amount_kobo: number; reversed_at: string; reversals: number };
  const bounceRows = ((bounced.data ?? []) as Bounce[]).slice(0, limit);
  type Pay = { reference: string; passenger_id: string };
  const refundRows = (refunds.data ?? []).map((r) => ({ ...r, payment: r.payments as unknown as Pay }));
  const ids = [...new Set([...refundRows.map((r) => r.payment.passenger_id), ...(payouts.data ?? []).map((p) => p.driver_id as string), ...bounceRows.map((b) => b.driver_id)])];
  const { data: profiles, error } = ids.length
    ? await db.from("profiles").select("id, first_name, last_name").in("id", ids)
    : { data: [], error: null };
  if (error) throw new Error(error.message);
  const nameOf = (id: string) => shortName((profiles ?? []).find((p) => p.id === id));

  const items: AttentionItem[] = [
    ...refundRows.map((r) => ({
      kind: "refund" as const,
      id: r.id as string,
      name: nameOf(r.payment.passenger_id),
      amountKobo: Number(r.amount_kobo),
      reference: r.refund_ref as string,
      paymentReference: r.payment.reference,
      attempts: Number(r.attempts),
      createdAt: r.created_at as string,
      ...(r.status === "pending" ? { waiting: true } : {}),
    })),
    ...(payouts.data ?? []).map((p) => ({
      kind: "payout" as const,
      id: p.id as string,
      name: nameOf(p.driver_id as string),
      amountKobo: Number(p.amount_kobo),
      reference: p.transfer_ref as string,
      attempts: Number(p.attempts),
      createdAt: p.created_at as string,
      ...(p.status === "pending" ? { waiting: true } : {}),
    })),
    ...bounceRows.map((b) => ({
      kind: "payout_bounce" as const,
      id: b.payout_id,
      name: nameOf(b.driver_id),
      amountKobo: Number(b.amount_kobo),
      reference: b.transfer_ref,
      attempts: Number(b.reversals),
      createdAt: b.reversed_at,
      driverId: b.driver_id,
    })),
  ];
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
