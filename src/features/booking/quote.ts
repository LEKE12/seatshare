import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { busSavingKobo } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { getInstanceDetail } from '@/features/search/search';
import { planSubsidy } from '@/features/companies/subsidy-plan';

export { bookingFeeFor, type FeeContext } from './fee';
export type BookingPeriod = 'day' | 'week' | 'month';
export type QuoteLine = {
  instanceId: string; departureAt: Date; pickupAt: Date; seatPriceKobo: number; bookingFeeKobo: number;
  /** What the passenger's company pays toward the seat. */
  subsidyKobo: number;
  /** What the passenger pays for this line: seat − subsidy + fee. */
  payKobo: number;
};
export type Quote = {
  tripId: string;
  pickupPosition: number;
  dropoffPosition: number;
  period: BookingPeriod;
  segmentM: number;
  lines: QuoteLine[];
  skipped: Array<{ departureAt: Date; reason: 'full' | 'already_booked' }>;
  totalKobo: number;
  busSavingKobo: number | null;
  /** Σ subsidy over the lines, and the paying company (null when no company subsidy applies). */
  subsidyKobo: number;
  companyName: string | null;
  /** Tells the passenger when their company covers only some days, or the prepaid balance ran out. */
  note: string | null;
};
export type QuoteInput = { instanceId: string; pickupPosition: number; dropoffPosition: number; period: BookingPeriod };
type Deps = { db: SupabaseClient; now?: () => Date };

export const parsePeriod = (v: string): BookingPeriod => (v === 'week' || v === 'month' ? v : 'day');
const DAYS: Record<BookingPeriod, number> = { day: 0, week: 7, month: 30 };
const DAY_MS = 86_400_000;
const REQUEST_CUTOFF_MS = 15 * 60_000;
export const TOO_CLOSE = 'Too close to departure to request this seat.';
const fail = (message: string) => ({ ok: false as const, message });

export async function quoteBooking(
  deps: Deps,
  passengerId: string,
  input: QuoteInput,
): Promise<{ ok: true; quote: Quote } | { ok: false; message: string }> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (!(input.period in DAYS)) return fail('Something went wrong, please try again.');

  const { data: me } = await db.from('profiles').select('verification_status').eq('id', passengerId).maybeSingle();
  if (me?.verification_status !== 'verified') return fail('Verify your identity to book.');

  const { data: chosen } = await db
    .from('trip_instances').select('id, trip_id, departure_at, trips!inner(driver_id, booking_mode)').eq('id', String(input.instanceId)).maybeSingle();
  if (chosen && (chosen.trips as unknown as { driver_id: string }).driver_id === passengerId) return fail("You can't book your own trip.");

  const detail = await getInstanceDetail({ db, now: () => now }, passengerId, input.instanceId, input.pickupPosition, input.dropoffPosition);
  if (!detail || !chosen) return fail("This ride isn't available.");

  const pickupOffsetMs = detail.result.pickupAt.getTime() - new Date(chosen.departure_at).getTime();
  const { data: stops } = await db
    .from('trip_stops').select('position, km_from_start_m').eq('trip_id', chosen.trip_id).in('position', [input.pickupPosition, input.dropoffPosition]);
  const km = (pos: number) => stops?.find((s) => s.position === pos)?.km_from_start_m;
  const segmentM = (km(input.dropoffPosition) ?? NaN) - (km(input.pickupPosition) ?? NaN);
  if (!Number.isFinite(segmentM)) return fail("This ride isn't available.");

  const start = new Date(chosen.departure_at);
  let q = db.from('trip_instances').select('id, departure_at, seats_offered')
    .eq('trip_id', chosen.trip_id).eq('status', 'scheduled').gte('departure_at', start.toISOString()).order('departure_at');
  q = input.period === 'day'
    ? q.eq('id', chosen.id)
    : q.lt('departure_at', new Date(start.getTime() + DAYS[input.period] * DAY_MS).toISOString());
  const { data: candidates } = await q;
  const ids = (candidates ?? []).map((c) => c.id);

  const { data: live } = await db.from('bookings').select('trip_instance_id, passenger_id, status, hold_expires_at')
    .in('trip_instance_id', ids)
    .or(`status.in.(requested,confirmed,boarded),and(status.eq.pending_payment,hold_expires_at.gt.${now.toISOString()})`);
  const taken = new Map<string, number>();
  const mine = new Set<string>();
  for (const b of live ?? []) {
    taken.set(b.trip_instance_id, (taken.get(b.trip_instance_id) ?? 0) + 1);
    if (b.passenger_id === passengerId) mine.add(b.trip_instance_id);
  }

  const approve = (chosen.trips as unknown as { booking_mode: string }).booking_mode === 'approve';
  let tooClose = 0;
  const lines: QuoteLine[] = [];
  const skipped: Quote['skipped'] = [];
  for (const c of candidates ?? []) {
    const departureAt = new Date(c.departure_at);
    const pickupAt = new Date(departureAt.getTime() + pickupOffsetMs);
    if (departureAt <= now) continue; // bookable only before the trip departs
    if (approve && departureAt.getTime() - REQUEST_CUTOFF_MS <= now.getTime()) {
      tooClose += 1; // the driver needs time to answer a request
      continue;
    }
    if (mine.has(c.id)) skipped.push({ departureAt, reason: 'already_booked' });
    else if ((taken.get(c.id) ?? 0) >= c.seats_offered) skipped.push({ departureAt, reason: 'full' });
    else {
      const seat = detail.result.seatPriceKobo;
      const fee = detail.result.bookingFeeKobo;
      lines.push({ instanceId: c.id, departureAt, pickupAt, seatPriceKobo: seat, bookingFeeKobo: fee, subsidyKobo: 0, payKobo: seat + fee });
    }
  }

  if (lines.length === 0) {
    if (tooClose > 0) return fail(TOO_CLOSE);
    if (input.period === 'day') {
      return fail(skipped[0]?.reason === 'already_booked' ? 'You already have a seat on this ride.' : 'This ride just filled up.');
    }
    return fail('There are no seats left in that period.');
  }
  const subsidy = await planSubsidy(
    db, passengerId, { tripId: chosen.trip_id, pickupPosition: input.pickupPosition, dropoffPosition: input.dropoffPosition }, lines, now,
  );
  if (subsidy) {
    lines.forEach((l, i) => {
      l.subsidyKobo = subsidy.amounts[i];
      l.payKobo = l.seatPriceKobo - l.subsidyKobo + l.bookingFeeKobo;
    });
  }
  const totalKobo = lines.reduce((sum, l) => sum + l.payKobo, 0);
  const settings = await getPricingSettings(db);
  let saving: number | null = 0;
  for (const l of lines) {
    // The saving compares the bus fare with what the passenger actually pays.
    const s = busSavingKobo(segmentM, l.seatPriceKobo - l.subsidyKobo, l.bookingFeeKobo, settings);
    if (s === null || saving === null) { saving = null; break; }
    saving += s;
  }
  return {
    ok: true,
    quote: {
      tripId: chosen.trip_id, pickupPosition: input.pickupPosition, dropoffPosition: input.dropoffPosition,
      period: input.period, segmentM, lines, skipped, totalKobo,
      busSavingKobo: saving === 0 ? null : saving,
      subsidyKobo: lines.reduce((sum, l) => sum + l.subsidyKobo, 0),
      companyName: subsidy?.companyName ?? null,
      note: subsidy?.note ?? null,
    },
  };
}
