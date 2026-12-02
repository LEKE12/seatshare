import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentProvider } from './payments/provider';

export type ConfirmOutcome = {
  status: 'confirmed' | 'partially_refund_due' | 'refund_due' | 'failed' | 'pending' | 'already_processed';
};
type Deps = { db: SupabaseClient; payments: PaymentProvider; now?: () => Date };

/** Truth comes from the provider's verifyCharge, never from webhook body amounts. Idempotent. */
export async function confirmPayment(deps: Deps, reference: string): Promise<ConfirmOutcome> {
  const { db, payments } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const charge = await payments.verifyCharge(reference);
  if (charge.status === 'not_found' || charge.status === 'pending') return { status: 'pending' };

  if (charge.status === 'failed') {
    const { error } = await db.rpc('mark_payment_failed', { p_reference: reference });
    if (error) throw new Error(error.message);
    return { status: 'failed' };
  }

  const { data, error } = await db.rpc('confirm_payment', {
    p_reference: reference, p_paid_amount_kobo: charge.amountKobo, p_now: now.toISOString(),
  });
  if (error) throw new Error(error.message);
  return { status: data as ConfirmOutcome['status'] };
}
