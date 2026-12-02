import { addDays, isoWeekday, lagosLocalToUtc } from '../../lib/time/lagos';

export const GENERATE_DAYS_AHEAD = 35;

export type ScheduleTrip = {
  kind: 'one_off' | 'repeating';
  departureTime: string;
  oneOffDate?: string | null;
  daysOfWeek?: number[] | null;
  startDate?: string | null;
  endDate?: string | null;
};

/** Real calendar date in YYYY-MM-DD form (rejects 2026-02-30). */
export function isRealDate(date: unknown): date is string {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const d = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === date;
}

/** HH:MM within 00:00-23:59. */
export function isValidTime(time: unknown): time is string {
  const m = typeof time === 'string' ? /^(\d{2}):(\d{2})$/.exec(time) : null;
  return !!m && Number(m[1]) <= 23 && Number(m[2]) <= 59;
}

/** UTC instants of a trip's departures (Lagos-local schedule) for `days` Lagos days from `fromDate` inclusive. */
export function departuresFor(trip: ScheduleTrip, fromDate: string, days: number): Date[] {
  const out: Date[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(fromDate, i);
    if (trip.kind === 'one_off') {
      if (date !== trip.oneOffDate) continue;
    } else {
      if (!trip.startDate || date < trip.startDate) continue;
      if (trip.endDate && date > trip.endDate) continue;
      if (!trip.daysOfWeek?.includes(isoWeekday(date))) continue;
    }
    out.push(lagosLocalToUtc(date, trip.departureTime));
  }
  return out;
}
