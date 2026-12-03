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

  private async preset(kind: 'transfer' | 'refund', key: string): Promise<boolean> {
    const { data, error } = await this.db.from('fake_presets').select('key').eq('kind', kind).eq('key', key).maybeSingle();
    if (error) throw new Error(error.message);
    return data !== null;
  }

  /** Fails when a fake_presets row of kind 'refund' exists for the payment reference. Idempotent per refundRef. */
  async refund(input: { reference: string; amountKobo: number; refundRef: string }): ReturnType<PaymentProvider['refund']> {
    const failed = await this.preset('refund', input.reference);
    const { error } = await this.db.from('fake_refunds').upsert(
      { refund_ref: input.refundRef, reference: input.reference, amount_kobo: input.amountKobo, status: failed ? 'failed' : 'success' },
      { onConflict: 'refund_ref', ignoreDuplicates: true },
    );
    if (error) throw new Error(error.message);
    const { data, error: e2 } = await this.db.from('fake_refunds').select('status').eq('refund_ref', input.refundRef).single();
    if (e2) throw new Error(e2.message);
    return data.status === 'success' ? { status: 'success', providerRef: `fake_rf_${input.refundRef}` } : { status: 'failed' };
  }

  /** Fails when a fake_presets row of kind 'transfer' exists for the destination account number. Idempotent per transferRef. */
  async transfer(input: {
    amountKobo: number;
    bankCode: string;
    accountNumber: string;
    accountName: string;
    transferRef: string;
  }): ReturnType<PaymentProvider['transfer']> {
    const failed = await this.preset('transfer', input.accountNumber);
    const { error } = await this.db.from('fake_transfers').upsert(
      { transfer_ref: input.transferRef, amount_kobo: input.amountKobo, status: failed ? 'failed' : 'success' },
      { onConflict: 'transfer_ref', ignoreDuplicates: true },
    );
    if (error) throw new Error(error.message);
    const { data, error: e2 } = await this.db.from('fake_transfers').select('status').eq('transfer_ref', input.transferRef).single();
    if (e2) throw new Error(e2.message);
    return data.status === 'success'
      ? { status: 'success', providerRef: `fake_tr_${input.transferRef}` }
      : { status: 'failed', reason: 'Fake transfer failed (preset)' };
  }

  /** Answers from fake_refunds: a row means the earlier attempt landed with that outcome. */
  async lookupRefund(input: { refundRef: string }): ReturnType<PaymentProvider['lookupRefund']> {
    const { data, error } = await this.db.from('fake_refunds').select('status').eq('refund_ref', input.refundRef).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { status: 'not_found' };
    return data.status === 'success' ? { status: 'success', providerRef: `fake_rf_${input.refundRef}` } : { status: 'failed' };
  }

  /** Answers from fake_transfers: a row means the earlier attempt landed with that outcome. */
  async lookupTransfer(transferRef: string): ReturnType<PaymentProvider['lookupTransfer']> {
    const { data, error } = await this.db.from('fake_transfers').select('status').eq('transfer_ref', transferRef).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return { status: 'not_found' };
    return data.status === 'success'
      ? { status: 'success', providerRef: `fake_tr_${transferRef}` }
      : { status: 'failed', reason: 'Fake transfer failed (preset)' };
  }
}
