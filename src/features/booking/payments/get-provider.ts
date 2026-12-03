import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import { env } from '@/lib/env';
import { FakePaymentProvider } from './fake-provider';
import { PaystackPaymentProvider, authEmailLookup, dbRecipientCache } from './paystack-provider';
import type { PaymentProvider } from './provider';

export function getPaymentProvider(db: SupabaseClient): PaymentProvider {
  switch (env.PAYMENT_PROVIDER) {
    case 'fake':
      return new FakePaymentProvider(db);
    case 'paystack':
      // env validation guarantees the key is set when Paystack is selected.
      return new PaystackPaymentProvider({
        secretKey: env.PAYSTACK_SECRET_KEY!,
        recipients: dbRecipientCache(db),
        emailFor: authEmailLookup(db),
      });
  }
}
