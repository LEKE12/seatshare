import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Notifier } from '@/features/notify/notifier';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { finaliseRefund } from '@/features/jobs/refunds';
import { settleTransfer, type Bank } from '@/features/settlement/payouts';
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
    // A transfer accepted earlier is recorded as paid at once; Paystack can still fail or reverse it later.
    // The ledger has no reversal posting for a paid payout, so staff must reconcile it.
    if (p.status === 'paid' && event !== 'transfer.success') {
      console.error(`paystack ${event} for paid payout ${transferRef}: staff must reconcile`);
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

/**
 * refund.* identifies the transaction (data.transaction_reference), not our refundRef. It is mapped to the payment's
 * pending refund claim only when that is unambiguous: exactly one pending claim, and the event amount equals it.
 * Otherwise nothing changes and the refunds job's lookupRefund re-drive settles the claim.
 */
async function onRefund(deps: Deps, event: string, data: Record<string, unknown>): Promise<void> {
  const { db } = deps;
  const tx = asRecord(data.transaction);
  const reference = typeof data.transaction_reference === 'string' ? data.transaction_reference : tx?.reference;
  if (typeof reference !== 'string') return;
  const { data: pay, error } = await db.from('payments').select('id, passenger_id').eq('reference', reference).maybeSingle();
  if (error) throw new Error(error.message);
  if (!pay) return;
  const { data: claims, error: ce } = await db
    .from('refunds')
    .select('refund_ref, amount_kobo, created_at')
    .eq('payment_id', pay.id)
    .eq('status', 'pending');
  if (ce) throw new Error(ce.message);
  if (!claims || claims.length !== 1) {
    // A refund Paystack accepted is recorded as succeeded at once; a later refund.failed needs a person.
    if (claims?.length === 0 && event === 'refund.failed') {
      console.error(`paystack refund.failed for payment ${reference} with no pending claim: staff must reconcile`);
    }
    return;
  }
  const [c] = claims;
  const amount = Number(c.amount_kobo);
  if (kobo(data.amount) !== amount) return;
  const found = await deps.payments.lookupRefund({
    reference,
    refundRef: c.refund_ref as string,
    amountKobo: amount,
    claimedAt: new Date(c.created_at as string),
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
