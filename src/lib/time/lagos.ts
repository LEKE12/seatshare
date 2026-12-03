// Africa/Lagos is UTC+1 all year (no daylight saving).
export const LAGOS_OFFSET_MINUTES = 60;

const MS_PER_MIN = 60_000;
const MS_PER_DAY = 86_400_000;

const pad = (n: number) => String(n).padStart(2, '0');

function parseDate(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`Invalid date: ${date}`);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Lagos local date (YYYY-MM-DD) and time (HH:MM) to the UTC instant. */
export function lagosLocalToUtc(date: string, time: string): Date {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) throw new Error(`Invalid time: ${time}`);
  const minutes = Number(m[1]) * 60 + Number(m[2]);
  return new Date(parseDate(date) + (minutes - LAGOS_OFFSET_MINUTES) * MS_PER_MIN);
}

function shifted(at: Date): Date {
  return new Date(at.getTime() + LAGOS_OFFSET_MINUTES * MS_PER_MIN);
}

function formatDate(d: Date): string {
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function lagosDate(at: Date): string {
  return formatDate(shifted(at));
}

export function lagosTime(at: Date): string {
  const s = shifted(at);
  return `${pad(s.getUTCHours())}:${pad(s.getUTCMinutes())}`;
}

/** Monday = 1 ... Sunday = 7. */
export function isoWeekday(date: string): number {
  const d = new Date(parseDate(date)).getUTCDay();
  return d === 0 ? 7 : d;
}

export function addDays(date: string, days: number): string {
  return formatDate(new Date(parseDate(date) + days * MS_PER_DAY));
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Friendly Lagos date for display, e.g. "Thu 3 Dec". */
export function lagosDateLabel(at: Date): string {
  const s = shifted(at);
  return `${WEEKDAYS[s.getUTCDay()]} ${s.getUTCDate()} ${MONTHS[s.getUTCMonth()]}`;
}

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
];

function parseMonth(month: string): { y: number; m: number } {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) throw new Error(`Invalid month: ${month}`);
  return { y: Number(m[1]), m: Number(m[2]) };
}

/** The Lagos calendar month ('YYYY-MM') of an instant. */
export function lagosMonth(at: Date): string {
  return lagosDate(at).slice(0, 7);
}

/** The month before a 'YYYY-MM' month. */
export function previousMonth(month: string): string {
  const { y, m } = parseMonth(month);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
}

/** The instant a Lagos calendar month starts (midnight Lagos on the 1st). */
export function lagosMonthStart(month: string): Date {
  parseMonth(month);
  return lagosLocalToUtc(`${month}-01`, '00:00');
}

/** Full month name and year, e.g. "November 2026". */
export function monthLabel(month: string): string {
  const { y, m } = parseMonth(month);
  return `${MONTH_NAMES[m - 1]} ${y}`;
}
