import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import type { PaymentProvider } from './provider';

/** Dev/test payment provider: the "checkout" is our own /dev/pay page. Task 7 completes charges via the database. */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';
  // The db is used by verifyCharge once fake charges exist (Task 7).
  constructor(readonly db: SupabaseClient) {}

  async initializeCharge(input: { reference: string }): Promise<{ authorizationUrl: string }> {
    return { authorizationUrl: `${env.APP_URL}/dev/pay/${input.reference}` };
  }

  async verifyCharge(): Promise<{ status: 'pending'; amountKobo: number }> {
    return { status: 'pending', amountKobo: 0 };
  }
}
