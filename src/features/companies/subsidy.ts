import type { SubsidyRule } from './types';

export type SubsidyContext = { isoWeekday: number; pickupPlaceId: string; dropoffPlaceId: string };

/** The most a company rule pays toward one seat (before monthly cap and prepaid balance). Mirrors SQL _subsidy_max. */
export function subsidyFor(rule: SubsidyRule, seatKobo: number, ctx: SubsidyContext): number {
  if (rule.allowedDays !== null && !rule.allowedDays.includes(ctx.isoWeekday)) return 0;
  if (rule.allowedPlaceIds !== null
    && !(rule.allowedPlaceIds.includes(ctx.pickupPlaceId) && rule.allowedPlaceIds.includes(ctx.dropoffPlaceId))) return 0;
  switch (rule.kind) {
    case 'fixed': return Math.min(rule.amountKobo ?? 0, seatKobo);
    case 'percent': return Math.floor((seatKobo * (rule.percent ?? 0)) / 100);
    case 'full': return seatKobo;
    default: return 0;
  }
}

export type SubsidyPlanLine = { instanceId: string; month: string /* 'YYYY-MM' Lagos */; wantKobo: number };

/**
 * Splits the subsidy over lines in the order given (date order): each line gets what it wants, limited by what is left of
 * its own month's cap and of the prepaid balance (null = invoice mode, no balance limit).
 */
export function allocateSubsidy(
  lines: SubsidyPlanLine[],
  usedThisMonthKobo: Record<string, number>,
  monthlyCapKobo: number | null,
  prepaidAvailableKobo: number | null,
): number[] {
  const used: Record<string, number> = { ...usedThisMonthKobo };
  let prepaidLeft = prepaidAvailableKobo === null ? Infinity : Math.max(0, prepaidAvailableKobo);
  return lines.map((l) => {
    let x = Math.max(0, l.wantKobo);
    if (monthlyCapKobo !== null) x = Math.min(x, Math.max(0, monthlyCapKobo - (used[l.month] ?? 0)));
    x = Math.min(x, prepaidLeft);
    used[l.month] = (used[l.month] ?? 0) + x;
    prepaidLeft -= x;
    return x;
  });
}
