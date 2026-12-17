import { randomInt } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { FakeMapsProvider } from '@/features/maps/fake-provider';
import { postTrip, type NewTripInput } from '@/features/trips/post-trip';
import { FakePaymentProvider } from '@/features/booking/payments/fake-provider';
import { quoteBooking } from '@/features/booking/quote';
import { startBooking } from '@/features/booking/start-booking';
import { confirmPayment } from '@/features/booking/confirm-payment';
import { getBillingSummary, invoiceAdjustmentKobo, startInvoicePayment, startTopUp } from '@/features/companies/billing';
import { invoicesJob, lowBalanceJob } from '@/features/jobs/invoices';
import { JOBS } from '@/features/jobs/run';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { deleteUserAndData } from '../../scripts/delete-user-core';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const maps = new FakeMapsProvider();
const payments = new FakePaymentProvider(db);
const notifier = new FakeNotifier(db);
const DEC1 = new Date('2026-12-01T08:00:00Z'); // 09:00 Lagos on the 1st
const NOV_NOW = new Date('2026-11-19T09:00:00Z'); // the November trip departs 2026-11-20 05:45Z
const MIN = 60_000;
const HOUR = 60 * MIN;
const users: string[] = [];
const companies: string[] = [];
const iso = (d: Date) => d.toISOString();

async function makeUser(opts: { driver?: boolean; admin?: boolean } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  users.push(data.user.id);
  await db.from('profiles').update({
    first_name: 'Ada', last_name: 'Obi', date_of_birth: '1990-01-01', gender: 'female', verification_status: 'verified',
    is_admin: opts.admin ?? false,
  }).eq('id', data.user.id).throwOnError();
  if (opts.driver) {
    await db.from('driver_applications').insert({
      user_id: data.user.id, status: 'approved', plate: `R${randomInt(100000, 999999)}XY`,
      make: 'Toyota', model: 'Corolla', colour: 'silver', seats: 4,
    }).throwOnError();
  }
  return data.user.id;
}

/** A company created in October (so November is billable) with one company admin. */
async function makeCompany(billing: 'invoice' | 'prepaid', feeKobo: number, rule: 'none' | 'full' = 'none') {
  const { data } = await db.from('companies').insert({
    name: 'Acme Ltd', billing_mode: billing, monthly_fee_kobo: feeKobo, created_at: '2026-10-01T09:00:00Z',
  }).select('id').single().throwOnError();
  const company = data!.id;
  companies.push(company);
  await db.from('company_subsidy_rules').insert({ company_id: company, kind: rule }).throwOnError();
  const admin = await makeUser();
  await db.from('company_members').insert({ company_id: company, user_id: admin, role: 'admin', joined_via: 'admin' }).throwOnError();
  return { company, admin };
}

/** Pays a checkout URL through the fake provider and the normal confirm path (the webhook calls confirmPayment). */
async function payCheckout(checkoutUrl: string, amountKobo: number): Promise<string> {
  const reference = checkoutUrl.split('/dev/pay/')[1];
  expect(reference).toMatch(/^cp_/);
  await db.from('fake_payment_charges').insert({ reference, status: 'success', amount_kobo: amountKobo }).throwOnError();
  await confirmPayment({ db, payments }, reference);
  return reference;
}

async function topUp(admin: string, kobo: number) {
  const r = await startTopUp({ db, payments }, admin, kobo);
  if (!r.ok) throw new Error(r.message);
  return payCheckout(r.checkoutUrl, kobo);
}

async function balance(account: string, company: string) {
  const { data, error } = await db.from('ledger_entries').select('debit_kobo, credit_kobo').eq('account', account).eq('company_id', company);
  if (error) throw error;
  return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo), 0);
}
const prepaid = (company: string) => balance('company_prepaid', company);
/** Debit-side balance (an asset): what the company owes. */
const receivable = async (company: string) => 0 - (await balance('company_receivable', company));
async function available(company: string, at: Date) {
  const { data, error } = await db.rpc('company_prepaid_available_at', { p_company: company, p_now: iso(at) });
  if (error) throw error;
  return Number(data);
}
async function invoice(company: string, month: string) {
  const { data } = await db.from('company_invoices').select('*').eq('company_id', company).eq('month', month).maybeSingle();
  return data;
}
async function issue(company: string, month: string, at: Date): Promise<string> {
  const { data, error } = await db.rpc('issue_invoice', { p_company: company, p_month: month, p_now: iso(at) });
  if (error) throw error;
  return data as string;
}
/** Every transaction touching this test's companies or any company payment balances. */
async function expectLedgerBalanced() {
  const [{ data: a }, { data: b }] = await Promise.all([
    db.from('ledger_entries').select('txn_id').in('company_id', companies),
    db.from('ledger_entries').select('txn_id').not('company_payment_id', 'is', null),
  ]);
  const txns = [...new Set([...(a ?? []), ...(b ?? [])].map((r) => r.txn_id))];
  expect(txns.length).toBeGreaterThan(0);
  const byTxn = new Map<string, number>();
  for (let i = 0; i < txns.length; i += 200) {
    const { data: rows } = await db.from('ledger_entries').select('txn_id, debit_kobo, credit_kobo').in('txn_id', txns.slice(i, i + 200));
    for (const r of rows ?? []) byTxn.set(r.txn_id, (byTxn.get(r.txn_id) ?? 0) + Number(r.debit_kobo) - Number(r.credit_kobo));
  }
  expect([...byTxn.entries()].filter(([, v]) => v !== 0)).toEqual([]);
}
async function companyNotifications(user: string) {
  const { data } = await db.from('notifications').select('title, body, url').eq('user_id', user);
  return data ?? [];
}

const novTrip: NewTripInput = {
  kind: 'one_off', oneOffDate: '2026-11-20', placeIds: ['gbagada-2', 'yaba', 'marina'], departureTime: '06:45',
  seatsOffered: 5, ratePerKmKobo: 4000, womenOnly: false, noSmoking: false, hasAc: true, quietRide: false, visibility: 'group',
};

/** Five fully subsidised ₦650 rides on a November group trip, completed and released in November: ₦3,250 of subsidy. */
async function novemberSubsidy(company: string): Promise<void> {
  const driver = await makeUser({ driver: true });
  await db.from('driver_applications').update({ seats: 7 }).eq('user_id', driver).throwOnError();
  await db.from('company_members').insert({ company_id: company, user_id: driver, role: 'staff', joined_via: 'admin' }).throwOnError();
  const t = await postTrip({ db, maps, now: () => NOV_NOW }, driver, novTrip);
  if (!t.ok) throw new Error(t.message);
  const { data: inst } = await db.from('trip_instances').select('id, departure_at').eq('trip_id', t.tripId).single();
  const bookings: string[] = [];
  for (let i = 0; i < 5; i++) {
    const rider = await makeUser();
    await db.from('company_members').insert({ company_id: company, user_id: rider, role: 'staff', joined_via: 'admin' }).throwOnError();
    const req = { instanceId: inst!.id, pickupPosition: 0, dropoffPosition: 2, period: 'day' as const };
    const q = await quoteBooking({ db, now: () => NOV_NOW }, rider, req);
    if (!q.ok) throw new Error(q.message);
    expect(q.quote.totalKobo).toBe(0);
    const r = await startBooking({ db, payments, now: () => NOV_NOW }, rider, { ...req, expectedTotalKobo: 0 });
    if (!r.ok) throw new Error(r.message);
    const { data: b } = await db.from('bookings').select('id, subsidy_kobo').eq('trip_instance_id', inst!.id).eq('passenger_id', rider).single();
    expect(Number(b!.subsidy_kobo)).toBe(65000);
    bookings.push(b!.id);
  }
  const ended = new Date(new Date(inst!.departure_at).getTime() + 40 * MIN);
  await db.from('trip_instances').update({ status: 'completed', ended_at: iso(ended) }).eq('id', inst!.id).throwOnError();
  await db.from('bookings').update({ status: 'completed' }).in('id', bookings).throwOnError();
  for (const id of bookings) {
    const { error } = await db.rpc('release_booking', { p_booking: id, p_now: iso(new Date(ended.getTime() + 121 * MIN)) });
    if (error) throw error;
  }
}

afterAll(async () => {
  for (const id of companies) await db.from('company_members').delete().eq('company_id', id);
  for (const id of users.splice(0)) await deleteUserAndData(db, id, notifier);
  for (const id of companies.splice(0)) {
    await db.from('company_subsidy_rules').delete().eq('company_id', id);
    await db.from('companies').delete().eq('id', id); // kept when ledger rows or invoices still name it
  }
});

describe('prepaid top-ups', () => {
  it('a ₦50,000 top-up through the fake checkout credits company_prepaid and the available balance', async () => {
    const { company, admin } = await makeCompany('prepaid', 0);
    const r = await startTopUp({ db, payments }, admin, 5_000_000);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.checkoutUrl).toMatch(/\/dev\/pay\/cp_[0-9a-f]{24}$/);
    expect(await prepaid(company)).toBe(0); // nothing until the charge is confirmed
    const reference = await payCheckout(r.checkoutUrl, 5_000_000);
    expect(await prepaid(company)).toBe(5_000_000);
    expect(await available(company, DEC1)).toBe(5_000_000);
    const { data: pay } = await db.from('company_payments').select('status, kind, amount_kobo, paid_at').eq('reference', reference).single();
    expect(pay).toMatchObject({ status: 'success', kind: 'topup', amount_kobo: 5_000_000 });
    // A second confirmation (webhook retry) posts nothing more.
    await confirmPayment({ db, payments }, reference);
    expect(await prepaid(company)).toBe(5_000_000);
    await expectLedgerBalanced();
  });

  it('a top-up below ₦10,000 is refused', async () => {
    const { admin } = await makeCompany('prepaid', 0);
    expect(await startTopUp({ db, payments }, admin, 999_900)).toEqual({ ok: false, message: 'Top up at least ₦10,000.' });
  });

  it('only a company admin of a prepaid company can top up', async () => {
    const staff = await makeUser();
    expect(await startTopUp({ db, payments }, staff, 5_000_000)).toEqual({ ok: false, message: 'Only company admins can do that.' });
    const { admin } = await makeCompany('invoice', 0);
    expect(await startTopUp({ db, payments }, admin, 5_000_000)).toEqual({ ok: false, message: 'Top-ups are only for prepaid companies.' });
  });

  it('a failed charge credits nothing', async () => {
    const { company, admin } = await makeCompany('prepaid', 0);
    const r = await startTopUp({ db, payments }, admin, 2_000_000);
    if (!r.ok) throw new Error(r.message);
    const reference = r.checkoutUrl.split('/dev/pay/')[1];
    await db.from('fake_payment_charges').insert({ reference, status: 'failed', amount_kobo: 2_000_000 }).throwOnError();
    await confirmPayment({ db, payments }, reference);
    const { data: pay } = await db.from('company_payments').select('status').eq('reference', reference).single();
    expect(pay!.status).toBe('failed');
    expect(await prepaid(company)).toBe(0);
  });
});

describe('monthly invoices', () => {
  it('invoicesJob on 1 December bills November once: fee plus released subsidy, and tells the company admins', async () => {
    expect(JOBS).toContain(invoicesJob);
    expect(JOBS).toContain(lowBalanceJob);
    const { company, admin } = await makeCompany('invoice', 5_000_000, 'full');
    await novemberSubsidy(company);
    expect(await receivable(company)).toBe(325_000);

    await invoicesJob.run({ db, notifier, payments }, DEC1);
    const inv = await invoice(company, '2026-11');
    expect(inv).toMatchObject({
      fee_kobo: 5_000_000, subsidy_kobo: 325_000, total_kobo: 5_325_000, paid_from_prepaid_kobo: 0, amount_due_kobo: 5_325_000,
      status: 'open',
    });
    expect(new Date(inv!.due_at).getTime() - new Date(inv!.issued_at).getTime()).toBe(14 * 24 * HOUR);
    expect(await receivable(company)).toBe(5_325_000);

    await invoicesJob.run({ db, notifier, payments }, new Date(DEC1.getTime() + HOUR));
    const { count } = await db.from('company_invoices').select('id', { count: 'exact', head: true }).eq('company_id', company);
    expect(count).toBe(1);
    expect(await receivable(company)).toBe(5_325_000); // the fee is posted once

    const notes = (await companyNotifications(admin)).filter((n) => n.title === 'Your SeatShare invoice for November 2026 is ready');
    expect(notes).toHaveLength(1);
    expect(notes[0].url).toBe('/company/billing');
    await expectLedgerBalanced();
  });

  it('does nothing before the month is over, and never bills a company for a month before it existed', async () => {
    const { company } = await makeCompany('invoice', 5_000_000);
    await invoicesJob.run({ db, notifier, payments }, new Date('2026-11-30T22:30:00Z')); // 23:30 Lagos on 30 Nov
    expect(await invoice(company, '2026-10')).toMatchObject({ fee_kobo: 5_000_000 }); // October is over
    expect(await invoice(company, '2026-11')).toBeNull();
    const { error } = await db.rpc('issue_invoice', { p_company: company, p_month: '2026-11', p_now: '2026-11-30T22:30:00Z' });
    expect(error?.message).toContain('MONTH_NOT_OVER');
    const { data: late } = await db.from('companies').insert({
      name: 'Late Ltd', billing_mode: 'invoice', monthly_fee_kobo: 5_000_000, created_at: '2026-12-01T10:00:00Z',
    }).select('id').single().throwOnError();
    companies.push(late!.id);
    await invoicesJob.run({ db, notifier, payments }, new Date('2026-12-02T08:00:00Z'));
    expect(await invoice(late!.id, '2026-11')).toBeNull();
  });

  it('never invoices a suspended company', async () => {
    const { company } = await makeCompany('invoice', 5_000_000);
    await db.from('companies').update({ status: 'suspended' }).eq('id', company).throwOnError();
    await invoicesJob.run({ db, notifier, payments }, DEC1);
    expect(await invoice(company, '2026-11')).toBeNull();
    expect(await invoice(company, '2026-10')).toBeNull();
  });

  it('prepaid: the fee comes out of the prepaid balance first, the rest is due', async () => {
    const { company, admin } = await makeCompany('prepaid', 5_000_000);
    await topUp(admin, 2_000_000);
    const id = await issue(company, '2026-11', DEC1);
    expect(await invoice(company, '2026-11')).toMatchObject({
      id, fee_kobo: 5_000_000, subsidy_kobo: 0, total_kobo: 5_000_000, paid_from_prepaid_kobo: 2_000_000, amount_due_kobo: 3_000_000,
      status: 'open',
    });
    expect(await prepaid(company)).toBe(0);
    expect(await receivable(company)).toBe(3_000_000);
    expect(await issue(company, '2026-11', DEC1)).toBe(id); // idempotent
    expect(await prepaid(company)).toBe(0);
    await expectLedgerBalanced();
  });

  it('a credit on company_receivable (a dispute refund after release) never makes an amount due negative', async () => {
    const { company } = await makeCompany('invoice', 500_000);
    // A dispute refund after release gave the company 700,000 back (credit on company_receivable).
    const txn = crypto.randomUUID();
    await db.from('ledger_entries').insert([
      { txn_id: txn, account: 'platform_fees', debit_kobo: 700_000, credit_kobo: 0 },
      { txn_id: txn, account: 'company_receivable', company_id: company, debit_kobo: 0, credit_kobo: 700_000 },
    ]).throwOnError();
    await issue(company, '2026-10', new Date('2026-11-01T08:00:00Z'));
    expect(await invoice(company, '2026-10')).toMatchObject({ total_kobo: 500_000, amount_due_kobo: 0, status: 'paid' });
    expect(await receivable(company)).toBe(-200_000); // the credit stays on the ledger
    await issue(company, '2026-11', DEC1);
    expect(await invoice(company, '2026-11')).toMatchObject({ total_kobo: 500_000, amount_due_kobo: 300_000, status: 'open' });
    const summary = await getBillingSummary(db, company, DEC1);
    expect(summary.owedKobo).toBe(300_000);
    expect(summary.invoices.map((i) => invoiceAdjustmentKobo(i, 'invoice'))).toEqual([-200_000, -500_000]);
    await expectLedgerBalanced();
  });

  it('an unpaid earlier invoice is not billed again by the next one', async () => {
    const { company } = await makeCompany('invoice', 500_000);
    await issue(company, '2026-10', new Date('2026-11-01T08:00:00Z'));
    await issue(company, '2026-11', DEC1);
    expect(await invoice(company, '2026-10')).toMatchObject({ amount_due_kobo: 500_000, status: 'open' });
    expect(await invoice(company, '2026-11')).toMatchObject({ amount_due_kobo: 500_000, status: 'open' });
    expect(await receivable(company)).toBe(1_000_000);
  });
});

describe('paying invoices', () => {
  it('paying through the fake checkout marks the invoice paid and clears company_receivable', async () => {
    const { company, admin } = await makeCompany('invoice', 5_000_000);
    const id = await issue(company, '2026-11', DEC1);
    const r = await startInvoicePayment({ db, payments }, admin, id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const reference = await payCheckout(r.checkoutUrl, 5_000_000);
    expect(await invoice(company, '2026-11')).toMatchObject({ status: 'paid' });
    expect(await receivable(company)).toBe(0);
    const { data: pay } = await db.from('company_payments').select('kind, invoice_id, status').eq('reference', reference).single();
    expect(pay).toMatchObject({ kind: 'invoice', invoice_id: id, status: 'success' });
    expect(await startInvoicePayment({ db, payments }, admin, id)).toEqual({ ok: false, message: 'This invoice is already paid.' });
    await expectLedgerBalanced();
  });

  it('another company admin cannot pay (or see) the invoice', async () => {
    const { company } = await makeCompany('invoice', 5_000_000);
    const { admin: other } = await makeCompany('invoice', 5_000_000);
    const id = await issue(company, '2026-11', DEC1);
    expect(await startInvoicePayment({ db, payments }, other, id)).toEqual({ ok: false, message: 'Something went wrong, please try again.' });
  });

  it('a platform admin can mark an invoice paid with a note, and it is audited', async () => {
    const { company } = await makeCompany('invoice', 5_000_000);
    const platform = await makeUser({ admin: true });
    const id = await issue(company, '2026-11', DEC1);
    const { error: noNote } = await db.rpc('admin_mark_invoice_paid', { p_admin: platform, p_invoice: id, p_note: ' ', p_now: iso(DEC1) });
    expect(noNote?.message).toContain('BAD_NOTE');
    const { error } = await db.rpc('admin_mark_invoice_paid', {
      p_admin: platform, p_invoice: id, p_note: 'Bank transfer ref 123', p_now: iso(DEC1),
    });
    expect(error).toBeNull();
    expect(await invoice(company, '2026-11')).toMatchObject({ status: 'paid' });
    expect(await receivable(company)).toBe(0);
    const { data: pay } = await db.from('company_payments').select('provider, kind, amount_kobo, note').eq('invoice_id', id).single();
    expect(pay).toMatchObject({ provider: 'manual', kind: 'invoice', amount_kobo: 5_000_000, note: 'Bank transfer ref 123' });
    const { data: audit } = await db.from('admin_audit_log').select('action, details').eq('target_id', id);
    expect(audit).toEqual([expect.objectContaining({ action: 'company_invoice_paid' })]);
    const { error: again } = await db.rpc('admin_mark_invoice_paid', { p_admin: platform, p_invoice: id, p_note: 'x', p_now: iso(DEC1) });
    expect(again?.message).toContain('INVOICE_PAID');
    const { error: notAdmin } = await db.rpc('admin_mark_invoice_paid', { p_admin: users[0], p_invoice: id, p_note: 'x', p_now: iso(DEC1) });
    expect(notAdmin?.message).toContain('NOT_ADMIN');
    await expectLedgerBalanced();
  });
});

describe('low balance warning', () => {
  it('warns the company admins once, and not again within 24 hours', async () => {
    const { company, admin } = await makeCompany('prepaid', 500_000);
    await topUp(admin, 1_000_000);
    await issue(company, '2026-11', DEC1); // the fee takes ₦5,000 of the ₦10,000
    expect(await available(company, DEC1)).toBe(500_000);
    const title = 'Your company ride balance is low (₦5,000 left)';
    const count = async () => (await companyNotifications(admin)).filter((n) => n.title === title).length;
    await lowBalanceJob.run({ db, notifier, payments }, DEC1);
    expect(await count()).toBe(1);
    await lowBalanceJob.run({ db, notifier, payments }, new Date(DEC1.getTime() + 23 * HOUR));
    expect(await count()).toBe(1);
    await lowBalanceJob.run({ db, notifier, payments }, new Date(DEC1.getTime() + 25 * HOUR));
    expect(await count()).toBe(2);
  });

  it('does not warn a company with enough balance', async () => {
    const { admin } = await makeCompany('prepaid', 0);
    await topUp(admin, 1_000_000);
    await lowBalanceJob.run({ db, notifier, payments }, DEC1);
    expect((await companyNotifications(admin)).filter((n) => n.title.startsWith('Your company ride balance is low'))).toHaveLength(0);
  });
});
