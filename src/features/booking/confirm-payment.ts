import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentProvider } from './payments/provider';
import type { Notifier } from '@/features/notify/notifier';
import { notify } from '@/features/notify/notify';
import { displayName } from '@/features/chat/chat';

export type ConfirmOutcome = {
  status: 'confirmed' | 'partially_refund_due' | 'refund_due' | 'failed' | 'pending' | 'already_processed';
};
type Deps = { db: SupabaseClient; payments: PaymentProvider; notifier?: Notifier; now?: () => Date };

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
  const status = data as ConfirmOutcome['status'];
  // Only the call that actually confirmed bookings notifies; 'already_processed' never does.
  if (deps.notifier && (status === 'confirmed' || status === 'partially_refund_due')) {
    await notifyConfirmed({ db, notifier: deps.notifier }, reference);
  }
  return { status };
}

/** Best effort: a notification failure must never undo or hide a confirmed payment. */
async function notifyConfirmed(deps: { db: SupabaseClient; notifier: Notifier }, reference: string): Promise<void> {
  try {
    const { db } = deps;
    const { data: pay } = await db.from('payments').select('id, passenger_id').eq('reference', reference).single();
    if (!pay) return;
    const { data: confirmed } = await db
      .from('bookings').select('id, trip_instances!inner(trips!inner(driver_id))')
      .eq('payment_id', pay.id).eq('status', 'confirmed');
    const driverIds = [...new Set((confirmed ?? []).map(
      (b) => (b.trip_instances as unknown as { trips: { driver_id: string } }).trips.driver_id,
    ))];
    if (driverIds.length === 0) return;
    const { data: me } = await db.from('profiles').select('first_name, last_name').eq('id', pay.passenger_id).maybeSingle();
    await notify(deps, pay.passenger_id, {
      kind: 'booking_confirmed', title: 'Your ride is booked', body: 'Your seat is confirmed.', url: '/bookings',
    });
    for (const driverId of driverIds) {
      await notify(deps, driverId, {
        kind: 'booking_confirmed', title: `New passenger: ${displayName(me ?? undefined)}`,
        body: 'A passenger has booked a seat on your trip.', url: '/drive',
      });
    }
  } catch (e) {
    console.error('confirm-payment notification failed:', e);
  }
}
