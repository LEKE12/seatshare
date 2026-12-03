import 'server-only';
import { env } from '@/lib/env';
import { PaystackBankResolver } from './paystack-bank-resolver';

export type ResolveResult = { ok: true; accountName: string } | { ok: false; reason: 'not_found' | 'provider_error' };

export interface BankResolver {
  resolve(bankCode: string, accountNumber: string): Promise<ResolveResult>;
}

const ACCOUNTS = new Map<string, ResolveResult>([
  ['0123456789', { ok: true, accountName: 'OKAFOR ADAEZE CHIOMA' }],
  ['0234567890', { ok: true, accountName: 'BAKARE TUNDE' }],
  ['0345678901', { ok: true, accountName: 'JOHN DOE' }],
  ['0999999999', { ok: false, reason: 'provider_error' }],
]);

class FakeBankResolver implements BankResolver {
  async resolve(_bankCode: string, accountNumber: string): Promise<ResolveResult> {
    if (!/^\d{10}$/.test(accountNumber)) return { ok: false, reason: 'not_found' };
    return ACCOUNTS.get(accountNumber) ?? { ok: false, reason: 'not_found' };
  }
}

export function getBankResolver(): BankResolver {
  switch (env.BANK_RESOLVER) {
    case 'fake':
      return new FakeBankResolver();
    case 'paystack':
      return new PaystackBankResolver(env.PAYSTACK_SECRET_KEY!);
  }
}
