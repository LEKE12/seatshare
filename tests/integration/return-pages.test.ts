import { randomInt, randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { createClient } from '@supabase/supabase-js';
import type { Database } from '@/lib/supabase/database.types';
import { deleteUserAndData } from '../../scripts/delete-user-core';
import { FakeNotifier } from '@/features/notify/fake-notifier';
import { startTopUp } from '@/features/companies/billing';
import type { PaymentProvider } from '@/features/booking/payments/provider';

// Paystack redirects to callback_url with `trxref` and `reference` appended; a repeated key reaches the page as an array.
const who = vi.hoisted(() => ({ userId: '', companyId: '' }));
vi.mock('next/navigation', () => ({
  notFound: () => { throw new Error('NOT_FOUND'); },
  redirect: (to: string) => { throw new Error(`REDIRECT ${to}`); },
}));
vi.mock('@/lib/auth/guards', () => ({ requireUser: async () => ({ userId: who.userId }) }));
vi.mock('@/features/companies/guards', () => ({ requireCompanyAdmin: async () => ({ userId: who.userId, companyId: who.companyId }) }));

import ReturnPage from '@/app/bookings/return/page';
import CompanyBillingPage from '@/app/company/billing/page';

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const users: string[] = [];
const companies: string[] = [];

async function makeUser(): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, '0')}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error('no user');
  users.push(data.user.id);
  return data.user.id;
}

afterAll(async () => {
  for (const c of companies) await db.from('companies').delete().eq('id', c);
  for (const u of users) await deleteUserAndData(db, u, new FakeNotifier(db));
});

type SP = Record<string, string | string[]>;
const sp = (v: SP) => Promise.resolve(v) as never;

describe('passenger return page', () => {
  async function pending() {
    const userId = await makeUser();
    const reference = `ss_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
    await db.from('payments').insert({ reference, passenger_id: userId, amount_kobo: 150000, provider: 'fake' }).throwOnError();
    who.userId = userId;
    return reference;
  }

  it('renders when Paystack repeats reference (?reference=X&reference=X)', async () => {
    const reference = await pending();
    const html = renderToStaticMarkup(await ReturnPage({ searchParams: sp({ trxref: reference, reference: [reference, reference] }) }));
    expect(html).toContain('Waiting for payment confirmation');
    expect(html).toContain(`/bookings/return?reference=${reference}"`);
  });

  it('renders with only ?trxref=X', async () => {
    const reference = await pending();
    const html = renderToStaticMarkup(await ReturnPage({ searchParams: sp({ trxref: reference }) }));
    expect(html).toContain('Waiting for payment confirmation');
  });

  it('still renders the plain ?reference=X the fake checkout uses', async () => {
    const reference = await pending();
    const html = renderToStaticMarkup(await ReturnPage({ searchParams: sp({ reference }) }));
    expect(html).toContain('Waiting for payment confirmation');
  });
});

describe('company billing return', () => {
  async function pending() {
    const { data } = await db.from('companies').insert({ name: 'Acme Ltd', billing_mode: 'prepaid', monthly_fee_kobo: 0 })
      .select('id').single().throwOnError();
    companies.push(data!.id);
    await db.from('company_subsidy_rules').insert({ company_id: data!.id, kind: 'none' }).throwOnError();
    const admin = await makeUser();
    await db.from('company_members').insert({ company_id: data!.id, user_id: admin, role: 'admin', joined_via: 'admin' }).throwOnError();
    const reference = `cp_${randomUUID().replace(/-/g, '').slice(0, 24)}`;
    const { error } = await db.rpc('start_company_payment', {
      p_admin: admin, p_kind: 'topup', p_amount: 1_000_000, p_invoice: null as unknown as string, p_reference: reference,
      p_now: new Date().toISOString(), p_provider: 'fake',
    });
    if (error) throw error;
    who.userId = admin;
    who.companyId = data!.id;
    return reference;
  }

  it('renders when Paystack repeats reference (?reference=X&reference=X)', async () => {
    const reference = await pending();
    const html = renderToStaticMarkup(await CompanyBillingPage({ searchParams: sp({ trxref: reference, reference: [reference, reference] }) }));
    expect(html).toContain('Waiting for payment confirmation');
    expect(html).toContain(`/company/billing?reference=${reference}"`);
  });

  it('sends Paystack a callback URL without its own reference', async () => {
    await pending();
    let callbackUrl = '';
    const payments = {
      name: 'fake',
      initializeCharge: async (i: { callbackUrl: string }) => { callbackUrl = i.callbackUrl; return { authorizationUrl: 'https://checkout.example/x' }; },
    } as unknown as PaymentProvider;
    const r = await startTopUp({ db, payments }, who.userId, 1_000_000);
    expect(r).toEqual({ ok: true, checkoutUrl: 'https://checkout.example/x' });
    expect(callbackUrl).toBe('http://localhost:3000/company/billing');
  });

  it('renders with only ?trxref=X', async () => {
    const reference = await pending();
    const html = renderToStaticMarkup(await CompanyBillingPage({ searchParams: sp({ trxref: reference }) }));
    expect(html).toContain('Waiting for payment confirmation');
  });
});
