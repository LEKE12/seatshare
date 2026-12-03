import Link from 'next/link';
import { lagosMonth, monthLabel, previousMonth } from '@/lib/time/lagos';
import { MONTH_RE } from '@/features/companies/reports';

function nextMonth(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
}

/** The requested Lagos month ('YYYY-MM'), or the current one when missing, malformed or in the future. */
export function pickMonth(requested: string | undefined, now: Date): string {
  const current = lagosMonth(now);
  return requested && MONTH_RE.test(requested) && requested <= current ? requested : current;
}

/** Previous / next month links for a company report page. */
export function MonthNav({ base, month, now }: { base: string; month: string; now: Date }) {
  const prev = previousMonth(month);
  const next = nextMonth(month);
  const hasNext = next <= lagosMonth(now);
  const link = 'rounded-full border border-line px-3 py-1.5 text-sm font-semibold text-brand';
  return (
    <nav aria-label="Month" className="flex items-center justify-between gap-2">
      <Link href={`${base}?month=${prev}`} className={link}>‹ {monthLabel(prev).split(' ')[0]}</Link>
      <span className="text-sm font-semibold">{monthLabel(month)}</span>
      {hasNext
        ? <Link href={`${base}?month=${next}`} className={link}>{monthLabel(next).split(' ')[0]} ›</Link>
        : <span aria-hidden="true" className="w-16" />}
    </nav>
  );
}
