import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Notifier } from '@/features/notify/notifier';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { finaliseRefund, reverseRefund } from '@/features/jobs/refunds';
import { reversePayout, settleTransfer, type Bank } from '@/features/settlement/payouts';
import type { PaymentProvider } from './provider';
import { verifyWebhookSignature } from './signature';
import { asRecord, kobo } from './paystack-http';

type Deps = { db: SupabaseClient; payments: PaymentProvider; notifier: Notifier; now?: () => Date };
type Input = { raw: string; signature: string | null; secret: string };

const OK = () => new Response('ok');
const isNotPending = (e: unknown) => e instanceof Error && /NOT_PENDING/.test(e.message);

/**
 * Payment provider webhooks (Paystack's scheme). The body only says which payment, payout or refund to look at: the
 * outcome always comes from the provider (verifyCharge, lookupTransfer, lookupRefund), never from the body, and is
 * recorded through the same functions the jobs use, so a webhook racing a job records once. Unknown events, unknown
 * references and malformed JSON are acknowledged with 200 so the provider stops retrying; an internal error throws
 * (500) so it retries later.
 */
export async function handlePaymentWebhook(deps: Deps, input: Input): Promise<Response> {
  if (!verifyWebhookSignature(input.raw, input.signature, input.secret)) {
    return new Response('invalid signature', { status: 401 });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.raw);
  } catch {
    return OK();
  }
  const event = asRecord(parsed)?.event;
  const data = asRecord(asRecord(parsed)?.data);
  if (typeof event !== 'string' || !data) return OK();

  switch (event) {
    case 'charge.success':
    case 'charge.failed':
      // Passenger payments and cp_ company payments; confirmPayment routes by reference and is idempotent.
      if (typeof data.reference === 'string') await confirmPayment(deps, data.reference);
      return OK();
    case 'transfer.success':
    case 'transfer.failed':
    case 'transfer.reversed':
      if (typeof data.reference === 'string') await onTransfer(deps, event, data.reference);
      return OK();
    case 'refund.processed':
    case 'refund.failed':
      await onRefund(deps, event, data);
      return OK();
    default:
      return OK();
  }
}

/** transfer.* carries our transferRef as data.reference. Settles a pending payout with the provider's answer. */
async function onTransfer(deps: Deps, event: string, transferRef: string): Promise<void> {
  const { db } = deps;
  const { data: p, error } = await db
    .from('payouts')
    .select('id, driver_id, amount_kobo, status, bank_code, bank_account_number, bank_account_name')
    .eq('transfer_ref', transferRef)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!p) return;
  if (p.status !== 'pending') {
    // An accepted transfer is recorded as paid at once; Paystack can still fail or reverse it later.
    if (p.status === 'paid' && event !== 'transfer.success') await reversePaid(deps, p, transferRef);
    // The one signal that a payout we recorded as failed did land: an admin retry would pay the driver twice.
    if ((p.status === 'failed' || p.status === 'failed_final') && event === 'transfer.success') {
      console.error(`paystack transfer.success for ${p.status} payout ${transferRef}: staff must reconcile before any retry`);
    }
    return;
  }
  const found = await deps.payments.lookupTransfer(transferRef);
  if (found.status !== 'success' && found.status !== 'failed') return;
  const now = (deps.now ?? (() => new Date()))();
  try {
    await settleTransfer(
      deps,
      {
        payoutId: p.id as string,
        driverId: p.driver_id as string,
        amount: Number(p.amount_kobo),
        transferRef,
        bank: { bank_code: p.bank_code, bank_account_number: p.bank_account_number, bank_account_name: p.bank_account_name } as Bank,
      },
      found.status === 'success',
      found.reason,
      now,
    );
  } catch (e) {
    if (!isNotPending(e)) throw e; // a job settled it first
  }
}

/** A paid payout Paystack failed or reversed: reverse it only when transfer/verify confirms the failure. */
async function reversePaid(
  deps: Deps,
  p: { id: unknown; driver_id: unknown; amount_kobo: unknown },
  transferRef: string,
): Promise<void> {
  const found = await deps.payments.lookupTransfer(transferRef);
  if (found.status !== 'failed') {
    console.error(`paystack reports ${found.status} for paid payout ${transferRef} after a failure event: staff must check`);
    return;
  }
  const now = (deps.now ?? (() => new Date()))();
  await reversePayout(deps, { payoutId: p.id as string, driverId: p.driver_id as string, amount: Number(p.amount_kobo) }, found.reason, now);
}

/**
 * refund.* identifies the transaction (data.transaction_reference), not our refundRef. It is mapped to the payment's
 * pending refund claim only when that is unambiguous: exactly one pending claim, and the event amount equals it.
 * Otherwise nothing changes and the refunds job's lookupRefund re-drive settles the claim.
 * refund.failed with no such claim may be about a refund already recorded as succeeded: see reverseSucceeded.
 */
async function onRefund(deps: Deps, event: string, data: Record<string, unknown>): Promise<void> {
  const { db } = deps;
  const tx = asRecord(data.transaction);
  const reference = typeof data.transaction_reference === 'string' ? data.transaction_reference : tx?.reference;
  if (typeof reference !== 'string') return;
  const { data: pay, error } = await db.from('payments').select('id, passenger_id').eq('reference', reference).maybeSingle();
  if (error) throw new Error(error.message);
  if (!pay) return;
  // A refund.failed naming (by Paystack id) one of our refunds is about that refund only, whatever else is pending:
  // reverse it if we recorded it as succeeded, otherwise (already reversed or failed: a replay) do nothing.
  const paystackId = data.id === undefined || data.id === null || data.id === '' ? null : String(data.id);
  if (event === 'refund.failed' && paystackId) {
    const { data: named, error: de } = await db
      .from('refunds')
      .select('refund_ref, amount_kobo, created_at, provider_ref, status')
      .eq('payment_id', pay.id)
      .eq('provider_ref', paystackId);
    if (de) throw new Error(de.message);
    if (named && named.length > 0) {
      const done = named.filter((x) => x.status === 'succeeded');
      if (done.length === 1) await reverseOne(deps, reference, done[0]);
      return;
    }
  }
  const { data: claims, error: ce } = await db
    .from('refunds')
    .select('refund_ref, amount_kobo, created_at, provider_ref')
    .eq('payment_id', pay.id)
    .eq('status', 'pending');
  if (ce) throw new Error(ce.message);
  const eventAmount = kobo(data.amount);
  if (claims?.length !== 1 || eventAmount !== Number(claims[0].amount_kobo)) {
    if (event === 'refund.failed') await reverseSucceeded(deps, pay.id as string, reference, data, eventAmount);
    return;
  }
  const [c] = claims;
  const amount = Number(c.amount_kobo);
  const found = await deps.payments.lookupRefund({
    reference,
    refundRef: c.refund_ref as string,
    amountKobo: amount,
    claimedAt: new Date(c.created_at as string),
    ...(c.provider_ref ? { providerRef: c.provider_ref as string } : {}),
  });
  if (found.status !== 'success' && found.status !== 'failed') return;
  try {
    await finaliseRefund(
      deps,
      { refundRef: c.refund_ref as string, paymentId: pay.id as string, amount, reference, passengerId: pay.passenger_id as string },
      found.status === 'success',
      found.providerRef,
    );
  } catch (e) {
    if (!isNotPending(e)) throw e; // the job finalised it first
  }
}

/**
 * refund.failed for a refund we recorded as succeeded (Paystack accepted it, then failed it). The refund is identified
 * by its Paystack id (our provider_ref), or else by being the payment's only succeeded refund of the event amount. It is
 * reversed only when the provider's refund list confirms the failure; reverse_refund locks the row, so a replay or a
 * racing delivery posts once. The amount is owed again and the refunds job retries it under the attempt cap.
 */
async function reverseSucceeded(
  deps: Deps,
  paymentId: string,
  reference: string,
  data: Record<string, unknown>,
  eventAmount: number | null,
): Promise<void> {
  const { data: done, error } = await deps.db
    .from('refunds')
    .select('refund_ref, amount_kobo, created_at, provider_ref')
    .eq('payment_id', paymentId)
    .eq('status', 'succeeded');
  if (error) throw new Error(error.message);
  const paystackId = data.id === undefined || data.id === null ? null : String(data.id);
  const byId = paystackId ? (done ?? []).filter((r) => r.provider_ref === paystackId) : [];
  const candidates = byId.length > 0 ? byId : (done ?? []).filter((r) => Number(r.amount_kobo) === eventAmount);
  if (candidates.length !== 1) {
    if (candidates.length > 1) console.error(`paystack refund.failed for payment ${reference} is ambiguous: staff must reconcile`);
    return;
  }
  await reverseOne(deps, reference, candidates[0]);
}

/** Reverses one succeeded refund once the provider's refund list confirms it failed; otherwise logs for staff. */
async function reverseOne(
  deps: Deps,
  reference: string,
  r: { refund_ref: unknown; amount_kobo: unknown; created_at: unknown; provider_ref?: unknown },
): Promise<void> {
  // With our stored Paystack id the lookup answers for exactly this refund; amount + time only when there is none.
  const providerRef = typeof r.provider_ref === 'string' && r.provider_ref ? r.provider_ref : undefined;
  const found = await deps.payments.lookupRefund({
    reference,
    refundRef: r.refund_ref as string,
    amountKobo: Number(r.amount_kobo),
    claimedAt: new Date(r.created_at as string),
    providerRef,
  });
  if (found.status !== 'failed') {
    console.error(`paystack reports ${found.status} for refund ${r.refund_ref as string} after refund.failed: staff must check`);
    return;
  }
  await reverseRefund(deps, r.refund_ref as string, found.providerRef);
}
