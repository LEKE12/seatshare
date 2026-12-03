import type { SupabaseClient } from "@supabase/supabase-js";

export type AttentionItem = {
  kind: "refund" | "payout";
  id: string;
  /** Passenger (refund) or driver (payout), as "First L.". */
  name: string;
  amountKobo: number;
  /** Our idempotency reference: refund_ref or transfer_ref. */
  reference: string;
  /** Refunds only: the original payment reference, which the provider knows the refund by. */
  paymentReference?: string;
  attempts: number;
  createdAt: string;
};

function shortName(p: { first_name: string | null; last_name: string | null } | undefined): string {
  const first = (p?.first_name ?? "").trim();
  const initial = (p?.last_name ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first || "Unknown";
}

/**
 * Refunds and payouts the jobs gave up on (failed_final, after 5 attempts), newest first. Staff check each one with the
 * provider: a refund is still owed to the passenger, a payout's money is still in transfers_in_transit.
 */
export async function listNeedsAttention(db: SupabaseClient, limit = 100): Promise<AttentionItem[]> {
  const [refunds, payouts] = await Promise.all([
    db
      .from("refunds")
      .select("id, refund_ref, amount_kobo, attempts, created_at, payments!inner(reference, passenger_id)")
      .eq("status", "failed_final")
      .order("created_at", { ascending: false })
      .limit(limit),
    db
      .from("payouts")
      .select("id, transfer_ref, driver_id, amount_kobo, attempts, created_at")
      .eq("status", "failed_final")
      .order("created_at", { ascending: false })
      .limit(limit),
  ]);
  if (refunds.error) throw new Error(refunds.error.message);
  if (payouts.error) throw new Error(payouts.error.message);
  type Pay = { reference: string; passenger_id: string };
  const refundRows = (refunds.data ?? []).map((r) => ({ ...r, payment: r.payments as unknown as Pay }));
  const ids = [...new Set([...refundRows.map((r) => r.payment.passenger_id), ...(payouts.data ?? []).map((p) => p.driver_id as string)])];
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
    })),
    ...(payouts.data ?? []).map((p) => ({
      kind: "payout" as const,
      id: p.id as string,
      name: nameOf(p.driver_id as string),
      amountKobo: Number(p.amount_kobo),
      reference: p.transfer_ref as string,
      attempts: Number(p.attempts),
      createdAt: p.created_at as string,
    })),
  ];
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
