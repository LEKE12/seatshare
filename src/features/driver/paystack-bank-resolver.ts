import 'server-only';
import { asRecord, notFound, paystackRequest, succeeded } from '@/features/booking/payments/paystack-http';
import type { BankResolver, ResolveResult } from './bank-resolver';

/** Resolves a NUBAN to its account name with Paystack's GET /bank/resolve. Never throws. */
export class PaystackBankResolver implements BankResolver {
  constructor(private readonly secretKey: string) {}

  async resolve(bankCode: string, accountNumber: string): Promise<ResolveResult> {
    if (!/^\d{10}$/.test(accountNumber) || !/^\d{3,6}$/.test(bankCode)) return { ok: false, reason: 'not_found' };
    const q = new URLSearchParams({ account_number: accountNumber, bank_code: bankCode });
    const r = await paystackRequest(this.secretKey, 'GET', `/bank/resolve?${q}`, 'GET /bank/resolve');
    // Paystack answers 422 (sometimes 400 "Could not resolve account name") when the account does not resolve.
    if (r.http === 422 || notFound(r, /could not resolve/i)) return { ok: false, reason: 'not_found' };
    const name = succeeded(r) ? asRecord(r.body.data)?.account_name : undefined;
    if (typeof name !== 'string' || !name.trim()) return { ok: false, reason: 'provider_error' };
    return { ok: true, accountName: name.trim() };
  }
}
