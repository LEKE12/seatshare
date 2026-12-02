import type { SupabaseClient } from "@supabase/supabase-js";

/** Total refund_payable credited to these bookings, in kobo. */
export async function refundedKobo(
  db: SupabaseClient,
  bookingIds: string[],
): Promise<number> {
  if (bookingIds.length === 0) return 0;
  const { data } = await db
    .from("ledger_entries")
    .select("credit_kobo")
    .eq("account", "refund_payable")
    .in("booking_id", bookingIds);
  return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo), 0);
}
