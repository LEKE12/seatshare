import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Staff "Retry" on a refund or payout the jobs gave up on (failed_final): it goes back to pending with no attempts
 * used, and the next jobs run re-drives it the usual safe way (ask the provider first; re-send with the same ref only
 * if the provider has no record). False when the row is not failed_final, or another refund for the same payment (or
 * payout for the same driver) is pending.
 */
export async function retryGivenUp(db: SupabaseClient, kind: "refund" | "payout", id: string): Promise<boolean> {
  const { data, error } = kind === "refund"
    ? await db.rpc("retry_failed_final_refund", { p_refund: id })
    : await db.rpc("retry_failed_final_payout", { p_payout: id });
  if (error) throw new Error(error.message);
  return data === true;
}
