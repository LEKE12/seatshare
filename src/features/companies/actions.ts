'use server';

import { redirect } from 'next/navigation';
import { requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getMailer } from '@/features/notify/get-mailer';
import { requireCompanyAdmin } from './guards';
import { finishEmailJoin, joinWithCode, startEmailJoin } from './join';
import { acceptInvite, inviteStaff } from './invites';
import { COMPANY_DONE, M, companyCodeForError, companyCodeForMessage } from './messages';
import { startInvoicePayment, startTopUp } from './billing';
import { getPaymentProvider } from '@/features/booking/payments/get-provider';
import { nairaToKobo } from '@/lib/money';

const text = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const now = () => new Date().toISOString();

// Forms post straight to these actions (no client JS); the outcome comes back as a fixed code in the query string.
export async function joinWithCodeAction(formData: FormData): Promise<void> {
  const { userId } = await requireUser('/join');
  const r = await joinWithCode({ db: createAdminSupabase() }, userId, text(formData, 'code'));
  redirect(r.ok ? `/join?done=c${COMPANY_DONE.joined}` : `/join?e=${companyCodeForMessage(r.message)}`);
}

export async function startEmailJoinAction(formData: FormData): Promise<void> {
  const { userId } = await requireUser('/join');
  const db = createAdminSupabase();
  const r = await startEmailJoin({ db, mailer: getMailer(db) }, userId, text(formData, 'email'));
  redirect(r.ok ? `/join?step=code&done=c${COMPANY_DONE.codeSent}` : `/join?e=${companyCodeForMessage(r.message)}`);
}

export async function finishEmailJoinAction(formData: FormData): Promise<void> {
  const { userId } = await requireUser('/join');
  const r = await finishEmailJoin({ db: createAdminSupabase() }, userId, text(formData, 'code'));
  redirect(r.ok ? `/join?done=c${COMPANY_DONE.joined}` : `/join?step=code&e=${companyCodeForMessage(r.message)}`);
}

export async function acceptInviteAction(formData: FormData): Promise<void> {
  const token = text(formData, 'token');
  if (!TOKEN.test(token)) redirect('/join');
  const { userId } = await requireUser(`/join/${token}`);
  const r = await acceptInvite({ db: createAdminSupabase() }, userId, token);
  redirect(r.ok ? `/join?done=c${COMPANY_DONE.joined}` : `/join/${token}?e=${companyCodeForMessage(r.message)}`);
}

export async function leaveCompanyAction(): Promise<void> {
  const { userId } = await requireUser('/join');
  const db = createAdminSupabase();
  // Admins are managed by the platform team; only staff leave on their own.
  const { data: m } = await db.from('company_members').select('role').eq('user_id', userId).eq('status', 'active').maybeSingle();
  if (m?.role === 'staff') await db.rpc('leave_company', { p_user: userId, p_now: now() });
  redirect('/join');
}

export async function inviteStaffAction(formData: FormData): Promise<void> {
  const { userId } = await requireCompanyAdmin();
  const db = createAdminSupabase();
  const emails = text(formData, 'emails').split(/[\s,;]+/).filter(Boolean);
  const r = await inviteStaff({ db, mailer: getMailer(db) }, userId, emails);
  redirect(r.ok ? `/company/invites?done=c${COMPANY_DONE.invited}` : `/company/invites?e=${companyCodeForMessage(r.message)}`);
}

export async function removeMemberAction(formData: FormData): Promise<void> {
  const { userId } = await requireCompanyAdmin();
  const target = text(formData, 'user');
  if (!UUID.test(target)) redirect('/company/staff');
  const { error } = await createAdminSupabase().rpc('remove_member', { p_admin: userId, p_user: target, p_now: now() });
  redirect(error ? `/company/staff?e=${companyCodeForError(error.message)}` : `/company/staff?done=c${COMPANY_DONE.removed}`);
}

export async function rotateInviteCodeAction(): Promise<void> {
  const { companyId } = await requireCompanyAdmin();
  const db = createAdminSupabase();
  const { data: code, error } = await db.rpc('_new_invite_code');
  if (error || !code) redirect(`/company?e=${companyCodeForMessage(M.generic)}`);
  const { error: e2 } = await db.from('companies').update({ invite_code: code }).eq('id', companyId);
  redirect(e2 ? `/company?e=${companyCodeForMessage(M.generic)}` : `/company?done=c${COMPANY_DONE.codeChanged}`);
}

export async function setInviteCodeEnabledAction(formData: FormData): Promise<void> {
  const { companyId } = await requireCompanyAdmin();
  const on = text(formData, 'enabled') === 'on';
  const { error } = await createAdminSupabase().from('companies').update({ invite_code_enabled: on }).eq('id', companyId);
  redirect(error ? `/company?e=${companyCodeForMessage(M.generic)}` : `/company?done=c${on ? COMPANY_DONE.codeOn : COMPANY_DONE.codeOff}`);
}

export async function startTopUpAction(formData: FormData): Promise<void> {
  const { userId } = await requireCompanyAdmin();
  const kobo = nairaToKobo(text(formData, 'amount'));
  if (kobo === null) redirect(`/company/billing?e=${companyCodeForMessage(M.topUpMin)}`);
  const db = createAdminSupabase();
  const r = await startTopUp({ db, payments: getPaymentProvider(db) }, userId, kobo);
  redirect(r.ok ? r.checkoutUrl : `/company/billing?e=${companyCodeForMessage(r.message)}`);
}

export async function startInvoicePaymentAction(formData: FormData): Promise<void> {
  const { userId } = await requireCompanyAdmin();
  const invoice = text(formData, 'invoice');
  if (!UUID.test(invoice)) redirect('/company/billing');
  const db = createAdminSupabase();
  const r = await startInvoicePayment({ db, payments: getPaymentProvider(db) }, userId, invoice);
  redirect(r.ok ? r.checkoutUrl : `/company/billing?e=${companyCodeForMessage(r.message)}`);
}
