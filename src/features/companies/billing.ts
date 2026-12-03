import 'server-only';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import type { PaymentProvider } from '@/features/booking/payments/provider';
import { M } from './messages';
import { getMembership } from './queries';

type Deps = { db: SupabaseClient; payments: PaymentProvider; now?: () => Date };
type StartResult = { ok: true; checkoutUrl: string } | { ok: false; message: string };

/** Company payment references start with this; the payment webhook and /dev/pay route them to the company flow. */
export const COMPANY_REF_PREFIX = 'cp_';
export const MIN_TOPUP_KOBO = 1_000_000;

const DB_ERRORS: Record<string, string> = {
  NOT_COMPANY_ADMIN: M.notAdmin,
  NOT_PREPAID: M.notPrepaid,
  TOPUP_TOO_SMALL: M.topUpMin,
  INVOICE_PAID: M.invoicePaid,
  AMOUNT_CHANGED: M.invoiceChanged,
};

export const isCompanyReference = (reference: string) => reference.startsWith(COMPANY_REF_PREFIX);

async function start(
  deps: Deps, adminId: string, kind: 'topup' | 'invoice', amountKobo: number, invoiceId: string | null,
): Promise<StartResult> {
  const { db, payments } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const reference = `${COMPANY_REF_PREFIX}${randomUUID().replace(/-/g, '').slice(0, 24)}`;
  const { error } = await db.rpc('start_company_payment', {
    p_admin: adminId, p_kind: kind, p_amount: amountKobo, p_invoice: invoiceId, p_reference: reference,
    p_now: now.toISOString(), p_provider: payments.name,
  });
  if (error) {
    const key = Object.keys(DB_ERRORS).find((k) => error.message.includes(k));
    return { ok: false, message: key ? DB_ERRORS[key] : M.generic };
  }
  try {
    const { authorizationUrl } = await payments.initializeCharge({
      reference, amountKobo, passengerId: adminId, // Paystack appends `trxref` and `reference` itself; adding our own would repeat the key.
      callbackUrl: `${env.APP_URL}/company/billing`,
    });
    return { ok: true, checkoutUrl: authorizationUrl };
  } catch {
    await db.rpc('mark_company_payment_failed', { p_reference: reference });
    return { ok: false, message: M.generic };
  }
}

/** A company admin tops up their prepaid company's ride balance (at least ₦10,000). */
export async function startTopUp(deps: Deps, adminId: string, amountKobo: number): Promise<StartResult> {
  if (!Number.isInteger(amountKobo) || amountKobo < MIN_TOPUP_KOBO) return { ok: false, message: M.topUpMin };
  return start(deps, adminId, 'topup', amountKobo, null);
}

/** A company admin pays the full amount due on one of their company's open invoices. */
export async function startInvoicePayment(deps: Deps, adminId: string, invoiceId: string): Promise<StartResult> {
  const m = await getMembership(deps.db, adminId);
  if (!m || m.role !== 'admin') return { ok: false, message: M.notAdmin };
  const { data: inv } = await deps.db.from('company_invoices').select('status, amount_due_kobo')
    .eq('id', invoiceId).eq('company_id', m.companyId).maybeSingle();
  if (!inv) return { ok: false, message: M.generic };
  if (inv.status !== 'open') return { ok: false, message: M.invoicePaid };
  return start(deps, adminId, 'invoice', Number(inv.amount_due_kobo), invoiceId);
}

export type CompanyConfirmOutcome = { status: 'confirmed' | 'amount_mismatch' | 'failed' | 'pending' | 'already_processed' | 'not_found' };

/** Truth comes from the provider's verifyCharge, never from webhook body amounts. Idempotent. */
export async function confirmCompanyPayment(deps: Deps, reference: string): Promise<CompanyConfirmOutcome> {
  const { db, payments } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const charge = await payments.verifyCharge(reference);
  if (charge.status === 'not_found' || charge.status === 'pending') return { status: 'pending' };
  if (charge.status === 'failed') {
    const { error } = await db.rpc('mark_company_payment_failed', { p_reference: reference });
    if (error) throw new Error(error.message);
    return { status: 'failed' };
  }
  const { data, error } = await db.rpc('confirm_company_payment', {
    p_reference: reference, p_paid: charge.amountKobo, p_now: now.toISOString(),
  });
  if (error) throw new Error(error.message);
  return { status: data as CompanyConfirmOutcome['status'] };
}

export type Invoice = {
  id: string;
  month: string;
  feeKobo: number;
  subsidyKobo: number;
  totalKobo: number;
  paidFromPrepaidKobo: number;
  amountDueKobo: number;
  status: 'open' | 'paid' | 'void';
  issuedAt: Date;
  dueAt: Date;
  paidAt: Date | null;
};
/**
 * What the amount due holds besides this month's fee and (invoice mode) subsidy: earlier charges not yet billed (> 0, e.g. a
 * prepaid shortfall at release) or a credit applied (< 0, e.g. a dispute refund after release).
 */
export function invoiceAdjustmentKobo(inv: Invoice, mode: 'invoice' | 'prepaid'): number {
  const expected = inv.feeKobo - inv.paidFromPrepaidKobo + (mode === 'invoice' ? inv.subsidyKobo : 0);
  return inv.amountDueKobo - expected;
}

export type CompanyPayment = {
  id: string;
  kind: 'topup' | 'invoice';
  amountKobo: number;
  provider: string;
  note: string | null;
  paidAt: Date | null;
};
export type BillingSummary = {
  billingMode: 'invoice' | 'prepaid';
  feeKobo: number;
  prepaidKobo: number;
  availableKobo: number;
  /** What the company owes on company_receivable; below 0 is a credit against the next invoice. */
  owedKobo: number;
  invoices: Invoice[];
  payments: CompanyPayment[];
};

/** Balances, invoices (newest first) and the last successful payments of a company. */
export async function getBillingSummary(db: SupabaseClient, companyId: string, now: Date): Promise<BillingSummary> {
  const [co, prepaid, receivable, available, invoices, pays] = await Promise.all([
    db.from('companies').select('billing_mode, monthly_fee_kobo').eq('id', companyId).single(),
    db.rpc('_company_balance', { p_company: companyId, p_account: 'company_prepaid' }),
    db.rpc('_company_balance', { p_company: companyId, p_account: 'company_receivable' }),
    db.rpc('company_prepaid_available_at', { p_company: companyId, p_now: now.toISOString() }),
    db.from('company_invoices').select('*').eq('company_id', companyId).order('month', { ascending: false }).limit(24),
    db.from('company_payments').select('id, kind, amount_kobo, provider, note, paid_at')
      .eq('company_id', companyId).eq('status', 'success').order('paid_at', { ascending: false }).limit(10),
  ]);
  for (const r of [co, prepaid, receivable, available, invoices, pays]) {
    if (r.error) throw new Error(`getBillingSummary: ${r.error.message}`);
  }
  return {
    billingMode: co.data!.billing_mode === 'prepaid' ? 'prepaid' : 'invoice',
    feeKobo: Number(co.data!.monthly_fee_kobo),
    prepaidKobo: Number(prepaid.data),
    availableKobo: Number(available.data),
    owedKobo: -Number(receivable.data),
    invoices: (invoices.data ?? []).map((i) => ({
      id: i.id, month: i.month, feeKobo: Number(i.fee_kobo), subsidyKobo: Number(i.subsidy_kobo), totalKobo: Number(i.total_kobo),
      paidFromPrepaidKobo: Number(i.paid_from_prepaid_kobo), amountDueKobo: Number(i.amount_due_kobo),
      status: i.status as Invoice['status'], issuedAt: new Date(i.issued_at), dueAt: new Date(i.due_at),
      paidAt: i.paid_at ? new Date(i.paid_at) : null,
    })),
    payments: (pays.data ?? []).map((p) => ({
      id: p.id, kind: p.kind === 'invoice' ? 'invoice' : 'topup', amountKobo: Number(p.amount_kobo), provider: p.provider,
      note: p.note, paidAt: p.paid_at ? new Date(p.paid_at) : null,
    })),
  };
}
