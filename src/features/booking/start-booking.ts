import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import { getPricingSettings } from '@/features/pricing/settings';
import type { Notifier } from '@/features/notify/notifier';
import type { PaymentProvider } from './payments/provider';
import { quoteBooking, type BookingPeriod } from './quote';
import { notifyConfirmed } from './confirm-payment';

type Deps = { db: SupabaseClient; payments: PaymentProvider; notifier?: Notifier; now?: () => Date };
type Input = { instanceId: string; pickupPosition: number; dropoffPosition: number; period: BookingPeriod; expectedTotalKobo: number };

const GENERIC = 'Something went wrong, please try again.';
const DB_ERRORS: Record<string, string> = {
  FULL: 'This ride just filled up.',
  ALREADY_BOOKED: 'You already have a seat on this ride.',
  DEPARTED: 'This ride has already left.',
  TOO_CLOSE: 'Too close to departure to request this seat.',
  NOT_AVAILABLE: "This ride isn't available.",
  SUBSIDY_CHANGED: 'Prices or seats changed. Please review again.',
};
/** A fully subsidised (₦0) booking is recorded with this provider and never reaches a payment provider. */
const FREE_PROVIDER = 'none';

export async function startBooking(
  deps: Deps,
  passengerId: string,
  input: Input,
): Promise<{ ok: true; reference: string; authorizationUrl: string } | { ok: false; message: string }> {
  const { db, payments } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const quoted = await quoteBooking({ db, now: () => now }, passengerId, input);
  if (!quoted.ok) return quoted;
  const { quote } = quoted;
  if (!Number.isInteger(input.expectedTotalKobo) || quote.totalKobo !== input.expectedTotalKobo) {
    return { ok: false, message: 'Prices or seats changed. Please review again.' };
  }

  const settings = await getPricingSettings(db);
  const reference = `ss_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
  const free = quote.totalKobo === 0;
  const { data: paymentId, error } = await db.rpc('create_booking_hold', {
    p_reference: reference, p_passenger: passengerId, p_provider: free ? FREE_PROVIDER : payments.name, p_now: now.toISOString(),
    p_hold_minutes: settings.holdMinutes,
    p_items: quote.lines.map((l) => ({
      instance_id: l.instanceId, pickup_position: quote.pickupPosition, dropoff_position: quote.dropoffPosition,
      segment_m: quote.segmentM, seat_price_kobo: l.seatPriceKobo, booking_fee_kobo: l.bookingFeeKobo,
      subsidy_kobo: l.subsidyKobo,
    })),
  });
  if (error) return { ok: false, message: DB_ERRORS[error.message] ?? GENERIC };
  // Paystack appends `trxref` and `reference` itself; adding our own would repeat the key.
  const callbackUrl = `${env.APP_URL}/bookings/return`;

  if (free) {
    // Nothing to pay: confirm (or send the request) straight away, without the payment provider.
    const { error: freeError } = await db.rpc('confirm_free_booking', { p_payment: paymentId as string, p_now: now.toISOString() });
    if (freeError) {
      await db.rpc('mark_payment_failed', { p_reference: reference });
      return { ok: false, message: GENERIC };
    }
    if (deps.notifier) await notifyConfirmed({ db, notifier: deps.notifier }, reference);
    return { ok: true, reference, authorizationUrl: `${callbackUrl}?reference=${reference}` };
  }

  try {
    const { authorizationUrl } = await payments.initializeCharge({
      reference, amountKobo: quote.totalKobo, passengerId, callbackUrl,
    });
    return { ok: true, reference, authorizationUrl };
  } catch {
    // The provider could not start the charge: release the hold so the seat is not stuck for 15 minutes.
    await db.rpc('mark_payment_failed', { p_reference: reference });
    return { ok: false, message: GENERIC };
  }
}
