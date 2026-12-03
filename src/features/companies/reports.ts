import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { lagosDate, lagosMonth } from '@/lib/time/lagos';
import { getMembership } from './queries';

export type CompanyRide = {
  bookingId: string;
  staffName: string;
  date: Date;
  route: string;
  seatKobo: number;
  /** What the company is actually charged for this ride (net of dispute refunds once released). */
  subsidyKobo: number;
  /** What the passenger paid, net of refunds. */
  staffPaidKobo: number;
  status: string;
};

export type StaffUsage = { staffName: string; rides: number; subsidyKobo: number; capKobo: number | null };
export type MonthSummary = { rides: number; subsidyKobo: number };

export const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const PAGE = 1000;

type RideRow = {
  booking_id: string; staff_name: string; departure_at: string; route: string; seat_kobo: number;
  company_paid_kobo: number; staff_paid_kobo: number; status: string;
};

/** Every company booking departing in a Lagos month ('YYYY-MM'), newest first. Read in pages so no row limit truncates it. */
export async function listCompanyRides(
  db: SupabaseClient, companyId: string, month: string, now: Date = new Date(),
): Promise<CompanyRide[]> {
  const out: CompanyRide[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db
      .rpc('company_rides_report', { p_company: companyId, p_month: month, p_now: now.toISOString() })
      .order('departure_at', { ascending: false }).order('booking_id').range(from, from + PAGE - 1);
    if (error) throw new Error(`listCompanyRides: ${error.message}`);
    const rows = (data ?? []) as RideRow[];
    for (const r of rows) {
      out.push({
        bookingId: r.booking_id, staffName: r.staff_name, date: new Date(r.departure_at), route: r.route,
        seatKobo: Number(r.seat_kobo), subsidyKobo: Number(r.company_paid_kobo), staffPaidKobo: Number(r.staff_paid_kobo),
        status: r.status,
      });
    }
    if (rows.length < PAGE) return out;
  }
}

/** Per person for a Lagos month: rides, what the company is charged and the monthly cap (null = none). */
export async function subsidyUsageByStaff(
  db: SupabaseClient, companyId: string, month: string, now: Date = new Date(),
): Promise<StaffUsage[]> {
  const { data, error } = await db.rpc('company_usage_by_staff', { p_company: companyId, p_month: month, p_now: now.toISOString() });
  if (error) throw new Error(`subsidyUsageByStaff: ${error.message}`);
  return ((data ?? []) as Array<{ staff_name: string; rides: number; subsidy_kobo: number; cap_kobo: number | null }>).map((r) => ({
    staffName: r.staff_name, rides: Number(r.rides), subsidyKobo: Number(r.subsidy_kobo),
    capKobo: r.cap_kobo === null ? null : Number(r.cap_kobo),
  }));
}

/** The month's ride count and company charge as one SQL aggregate. */
export async function companyMonthSummary(
  db: SupabaseClient, companyId: string, month: string, now: Date = new Date(),
): Promise<MonthSummary> {
  const { data, error } = await db.rpc('company_month_summary', { p_company: companyId, p_month: month, p_now: now.toISOString() });
  if (error) throw new Error(`companyMonthSummary: ${error.message}`);
  const r = ((data ?? []) as Array<{ rides: number; subsidy_kobo: number }>)[0];
  return { rides: Number(r?.rides ?? 0), subsidyKobo: Number(r?.subsidy_kobo ?? 0) };
}

export const CSV_HEADER = 'date,staff,route,status,seat_naira,company_paid_naira,staff_paid_naira';

/** A text cell: neutralise spreadsheet formulas (= + - @, tab, CR), then quote when it holds , " or a line break. */
export function csvText(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** Integer kobo as naira with exactly 2 decimals and no separators, e.g. 65000 → "650.00". */
export function csvNaira(kobo: number): string {
  const abs = Math.abs(kobo);
  return `${kobo < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function ridesCsv(rows: CompanyRide[]): string {
  const lines = rows.map((r) => [
    lagosDate(r.date), csvText(r.staffName), csvText(r.route), csvText(r.status),
    csvNaira(r.seatKobo), csvNaira(r.subsidyKobo), csvNaira(r.staffPaidKobo),
  ].join(','));
  return [CSV_HEADER, ...lines].join('\r\n') + '\r\n';
}

export function exportFilename(companyName: string, month: string): string {
  const slug = companyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'company';
  return `seatshare-${slug}-${month}.csv`;
}

export type ExportResult =
  | { ok: true; filename: string; body: string }
  | { ok: false; status: 400 | 403 };

/** The CSV export for a signed-in user: company admins only (anyone else, or no user, is refused with 403). */
export async function buildRidesExport(
  db: SupabaseClient, userId: string | null, month: string | null, now: Date = new Date(),
): Promise<ExportResult> {
  if (!userId) return { ok: false, status: 403 };
  // The same checks as requireCompanyAdmin (verified identity, active account), answered with 403 instead of a redirect.
  const { data: profile } = await db.from('profiles').select('status, verification_status').eq('id', userId).maybeSingle();
  if (profile?.status !== 'active' || profile.verification_status !== 'verified') return { ok: false, status: 403 };
  const m = await getMembership(db, userId);
  if (!m || m.role !== 'admin') return { ok: false, status: 403 };
  const useMonth = month ?? lagosMonth(now);
  if (!MONTH_RE.test(useMonth)) return { ok: false, status: 400 };
  const rows = await listCompanyRides(db, m.companyId, useMonth, now);
  return { ok: true, filename: exportFilename(m.companyName, useMonth), body: ridesCsv(rows) };
}

/** What the company owes on all its open invoices (SQL aggregate, not limited to the latest invoices). */
export async function openInvoicesDueKobo(db: SupabaseClient, companyId: string): Promise<number> {
  const { data, error } = await db.rpc('company_open_invoices_due', { p_company: companyId });
  if (error) throw new Error(`openInvoicesDueKobo: ${error.message}`);
  return Number(data ?? 0);
}
