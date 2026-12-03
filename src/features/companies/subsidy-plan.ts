import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { formatNaira } from '@/lib/money';
import { isoWeekday, lagosDate } from '@/lib/time/lagos';
import { getMembership } from './queries';
import { allocateSubsidy, subsidyFor } from './subsidy';
import type { SubsidyRule } from './types';

export const BALANCE_USED_UP = "Your company's ride balance is used up — you pay the full price for these days.";

export type SubsidyPlan = {
  companyName: string;
  /** Per line, in the order given (date order). */
  amounts: number[];
  note: string | null;
};
type PlanLine = { instanceId: string; departureAt: Date; seatPriceKobo: number };
type TripRef = { tripId: string; pickupPosition: number; dropoffPosition: number };

const ruleOf = (r: {
  kind: string; amount_kobo: number | null; percent: number | null; monthly_cap_kobo: number | null;
  allowed_days: number[] | null; allowed_place_ids: string[] | null;
}): SubsidyRule => ({
  kind: r.kind === 'fixed' || r.kind === 'percent' || r.kind === 'full' ? r.kind : 'none',
  amountKobo: r.amount_kobo === null ? null : Number(r.amount_kobo),
  percent: r.percent,
  monthlyCapKobo: r.monthly_cap_kobo === null ? null : Number(r.monthly_cap_kobo),
  allowedDays: r.allowed_days,
  allowedPlaceIds: r.allowed_place_ids,
});

/**
 * What the passenger's company pays toward each line, or null when no company subsidy applies: only a group/both trip of the
 * passenger's own company whose driver is still a member. create_booking_hold re-checks all of this under the company lock.
 */
export async function planSubsidy(
  db: SupabaseClient, passengerId: string, trip: TripRef, lines: PlanLine[], now: Date,
): Promise<SubsidyPlan | null> {
  if (lines.length === 0) return null;
  const { data: t } = await db.from('trips').select('visibility, company_id, driver_id').eq('id', trip.tripId).maybeSingle();
  if (!t || t.visibility === 'public' || !t.company_id) return null;
  const [mine, driver] = await Promise.all([getMembership(db, passengerId), getMembership(db, t.driver_id)]);
  if (!mine || mine.companyId !== t.company_id || driver?.companyId !== t.company_id) return null;

  const [{ data: ruleRow }, { data: company }, { data: stops }] = await Promise.all([
    db.from('company_subsidy_rules').select('kind, amount_kobo, percent, monthly_cap_kobo, allowed_days, allowed_place_ids')
      .eq('company_id', t.company_id).maybeSingle(),
    db.from('companies').select('billing_mode').eq('id', t.company_id).single(),
    db.from('trip_stops').select('position, place_id').eq('trip_id', trip.tripId).in('position', [trip.pickupPosition, trip.dropoffPosition]),
  ]);
  if (!ruleRow || !company) return null;
  const rule = ruleOf(ruleRow);
  if (rule.kind === 'none') return null;
  const place = (pos: number) => stops?.find((s) => s.position === pos)?.place_id ?? '';

  const plan = lines.map((l) => {
    const date = lagosDate(l.departureAt);
    return {
      instanceId: l.instanceId,
      month: date.slice(0, 7),
      wantKobo: subsidyFor(rule, l.seatPriceKobo, {
        isoWeekday: isoWeekday(date), pickupPlaceId: place(trip.pickupPosition), dropoffPlaceId: place(trip.dropoffPosition),
      }),
    };
  });
  const months = [...new Set(plan.map((p) => p.month))];
  const used: Record<string, number> = {};
  if (rule.monthlyCapKobo !== null) {
    await Promise.all(months.map(async (m) => {
      const { data, error } = await db.rpc('company_subsidy_used_at', {
        p_company: t.company_id, p_user: passengerId, p_month: m, p_now: now.toISOString(),
      });
      if (error) throw new Error(`company_subsidy_used_at: ${error.message}`);
      used[m] = Number(data);
    }));
  }
  let prepaid: number | null = null;
  if (company.billing_mode === 'prepaid') {
    const { data, error } = await db.rpc('company_prepaid_available_at', { p_company: t.company_id, p_now: now.toISOString() });
    if (error) throw new Error(`company_prepaid_available_at: ${error.message}`);
    prepaid = Number(data);
  }

  const capped = allocateSubsidy(plan, used, rule.monthlyCapKobo, null);
  const amounts = allocateSubsidy(plan, used, rule.monthlyCapKobo, prepaid);
  const covered = amounts.filter((a) => a > 0).length;
  const total = amounts.reduce((s, a) => s + a, 0);
  const notes: string[] = [];
  if (covered > 0 && covered < lines.length) notes.push(`${mine.companyName} covers ${formatNaira(total)} on ${covered} of ${lines.length} days.`);
  if (amounts.some((a, i) => a === 0 && capped[i] > 0)) notes.push(BALANCE_USED_UP);
  return { companyName: mine.companyName, amounts, note: notes.length ? notes.join(' ') : null };
}
