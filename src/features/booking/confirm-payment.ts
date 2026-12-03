import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PaymentProvider } from './payments/provider';
import type { Notifier } from '@/features/notify/notifier';
import { notify } from '@/features/notify/notify';
import { displayName } from '@/features/chat/chat';
import { getPolicySettings } from '@/features/policy/settings';
import { confirmCompanyPayment, isCompanyReference } from '@/features/companies/billing';

export type ConfirmOutcome = {
  status: 'confirmed' | 'partially_refund_due' | 'refund_due' | 'failed' | 'pending' | 'already_processed';
};
type Deps = { db: SupabaseClient; payments: PaymentProvider; notifier?: Notifier; now?: () => Date };

/** Truth comes from the provider's verifyCharge, never from webhook body amounts. Idempotent. */
export async function confirmPayment(deps: Deps, reference: string): Promise<ConfirmOutcome> {
  const { db, payments } = deps;
  const now = (deps.now ?? (() => new Date()))();
  // Company top-ups and invoice payments have their own table and ledger postings.
  if (isCompanyReference(reference)) {
    const r = await confirmCompanyPayment({ db, payments, now: () => now }, reference);
    return { status: r.status === 'confirmed' || r.status === 'amount_mismatch' ? 'confirmed' : r.status === 'not_found' ? 'pending' : r.status };
  }
  // A ₦0 booking never went to the provider; confirm_free_booking already settled it.
  const { data: own } = await db.from('payments').select('provider').eq('reference', reference).maybeSingle();
  if (own?.provider === 'none') return { status: 'already_processed' };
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
export async function notifyConfirmed(deps: { db: SupabaseClient; notifier: Notifier }, reference: string): Promise<void> {
  try {
    const { db } = deps;
    const { data: pay } = await db.from('payments').select('id, passenger_id').eq('reference', reference).single();
    if (!pay) return;
    const { data: held } = await db
      .from('bookings').select('id, status, trip_instances!inner(trips!inner(driver_id))')
      .eq('payment_id', pay.id).in('status', ['confirmed', 'requested']);
    const driverOf = (b: { trip_instances: unknown }) => (b.trip_instances as { trips: { driver_id: string } }).trips.driver_id;
    const confirmedDrivers = [...new Set((held ?? []).filter((b) => b.status === 'confirmed').map(driverOf))];
    const requestedDrivers = [...new Set((held ?? []).filter((b) => b.status === 'requested').map(driverOf))];
    if (confirmedDrivers.length === 0 && requestedDrivers.length === 0) return;
    const { data: me } = await db.from('profiles').select('first_name, last_name').eq('id', pay.passenger_id).maybeSingle();
    if (confirmedDrivers.length > 0) {
      await notify(deps, pay.passenger_id, {
        kind: 'booking_confirmed', title: 'Your ride is booked', body: 'Your seat is confirmed.', url: '/bookings',
      });
    }
    for (const driverId of confirmedDrivers) {
      await notify(deps, driverId, {
        kind: 'booking_confirmed', title: `New passenger: ${displayName(me ?? undefined)}`,
        body: 'A passenger has booked a seat on your trip.', url: '/drive',
      });
    }
    if (requestedDrivers.length > 0) {
      const { minutes } = await requestWindow(db);
      for (const driverId of requestedDrivers) {
        await notify(deps, driverId, {
          kind: 'request_received', title: 'New seat request',
          body: `${displayName(me ?? undefined)} wants a seat — accept within ${minutes} min`, url: '/drive/requests',
        }, { sms: true });
      }
    }
  } catch (e) {
    console.error('confirm-payment notification failed:', e);
  }
}

async function requestWindow(db: SupabaseClient): Promise<{ minutes: number }> {
  return { minutes: (await getPolicySettings(db)).requestExpiryMinutes };
}
