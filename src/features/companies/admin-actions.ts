'use server';

import { redirect } from 'next/navigation';
import { requireAdmin } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { normalizeNigerianPhone } from '@/lib/phone';
import { nairaToKobo } from '@/lib/money';
import { COMPANY_DONE, companyCodeForError } from './messages';

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createCompanyAction(formData: FormData): Promise<void> {
  const { userId } = await requireAdmin();
  const fee = nairaToKobo(text(formData, 'fee'));
  const mode = text(formData, 'billingMode');
  const domains = text(formData, 'domains').split(/[,\s]+/).filter(Boolean);
  if (fee === null) redirect('/admin/companies?e=c3');
  if (mode !== 'invoice' && mode !== 'prepaid') redirect('/admin/companies?e=c0');
  const { data, error } = await createAdminSupabase().rpc('admin_create_company', {
    p_admin: userId, p_name: text(formData, 'name'), p_domains: domains, p_billing_mode: mode, p_fee: fee,
    p_now: new Date().toISOString(),
  });
  if (error || !data) redirect(`/admin/companies?e=${companyCodeForError(error?.message ?? '')}`);
  redirect(`/admin/companies/${data}?done=c${COMPANY_DONE.created}`);
}

export async function setCompanyAdminAction(formData: FormData): Promise<void> {
  const { userId } = await requireAdmin();
  const company = text(formData, 'company');
  if (!UUID.test(company)) redirect('/admin/companies');
  const back = `/admin/companies/${company}`;
  const phone = normalizeNigerianPhone(text(formData, 'phone'));
  if (!phone) redirect(`${back}?e=c4`);
  const db = createAdminSupabase();
  const { data: profile } = await db.from('profiles').select('id').eq('phone', phone).maybeSingle();
  if (!profile) redirect(`${back}?e=c5`);
  const { error } = await db.rpc('admin_set_company_admin', {
    p_admin: userId, p_company: company, p_user: profile.id, p_now: new Date().toISOString(),
  });
  if (error) redirect(`${back}?e=${companyCodeForError(error.message)}`);
  redirect(`${back}?done=c${COMPANY_DONE.admin}`);
}

export async function setSubsidyRuleAction(formData: FormData): Promise<void> {
  const { userId } = await requireAdmin();
  const company = text(formData, 'company');
  if (!UUID.test(company)) redirect('/admin/companies');
  const back = `/admin/companies/${company}`;
  const kind = text(formData, 'kind');
  const optKobo = (k: string): number | null | undefined => {
    const v = text(formData, k);
    return v === '' ? null : (nairaToKobo(v) ?? undefined);
  };
  const amount = optKobo('amount');
  const cap = optKobo('cap');
  const pctText = text(formData, 'percent');
  const percent = pctText === '' ? null : /^\d{1,3}$/.test(pctText) ? Number(pctText) : undefined;
  if (amount === undefined || cap === undefined || percent === undefined) redirect(`${back}?e=c7`);
  const days = text(formData, 'days').split(/[,\s]+/).filter(Boolean).map(Number);
  if (days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) redirect(`${back}?e=c7`);
  const places = text(formData, 'places').split(/[,\s]+/).filter(Boolean);
  const { error } = await createAdminSupabase().rpc('admin_set_subsidy_rule', {
    p_admin: userId, p_company: company, p_now: new Date().toISOString(),
    p_rule: {
      kind, amount_kobo: amount, percent, monthly_cap_kobo: cap,
      allowed_days: days.length ? days : null, allowed_place_ids: places.length ? places : null,
    },
  });
  if (error) redirect(`${back}?e=${companyCodeForError(error.message)}`);
  redirect(`${back}?done=c${COMPANY_DONE.rule}`);
}

export async function markInvoicePaidAction(formData: FormData): Promise<void> {
  const { userId } = await requireAdmin();
  const company = text(formData, 'company');
  const invoice = text(formData, 'invoice');
  if (!UUID.test(company) || !UUID.test(invoice)) redirect('/admin/companies');
  const back = `/admin/companies/${company}`;
  const { error } = await createAdminSupabase().rpc('admin_mark_invoice_paid', {
    p_admin: userId, p_invoice: invoice, p_note: text(formData, 'note'), p_now: new Date().toISOString(),
  });
  if (error) redirect(`${back}?e=${companyCodeForError(error.message)}`);
  redirect(`${back}?done=c${COMPANY_DONE.invoiceMarkedPaid}`);
}
