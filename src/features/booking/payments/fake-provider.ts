import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import type { PaymentProvider } from './provider';

/** Dev/test payment provider: the "checkout" is our own /dev/pay page; charge outcomes live in fake_payment_charges. */
export class FakePaymentProvider implements PaymentProvider {
  readonly name = 'fake';
  constructor(readonly db: SupabaseClient) {}

  async initializeCharge(input: { reference: string }): Promise<{ authorizationUrl: string }> {
    return { authorizationUrl: `${env.APP_URL}/dev/pay/${input.reference}` };
  }

  async verifyCharge(reference: string): ReturnType<PaymentProvider['verifyCharge']> {
    const { data, error } = await this.db
      .from('fake_payment_charges')
      .select('status, amount_kobo')
      .eq('reference', reference)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { status: 'pending', amountKobo: 0 };
    return { status: data.status as 'success' | 'failed', amountKobo: Number(data.amount_kobo) };
  }
}
