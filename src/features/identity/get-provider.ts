import 'server-only';
import { env } from '@/lib/env';
import { FakeIdentityProvider } from './fake-provider';
import { PremblyIdentityProvider } from './prembly-provider';
import type { IdentityProvider } from './provider';

export function getIdentityProvider(): IdentityProvider {
  switch (env.IDENTITY_PROVIDER) {
    case 'fake':
      return new FakeIdentityProvider();
    case 'prembly':
      return new PremblyIdentityProvider({ apiKey: env.PREMBLY_API_KEY!, appId: env.PREMBLY_APP_ID!, baseUrl: env.PREMBLY_BASE_URL });
  }
}
