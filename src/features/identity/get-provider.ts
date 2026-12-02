import 'server-only';
import { env } from '@/lib/env';
import { FakeIdentityProvider } from './fake-provider';
import type { IdentityProvider } from './provider';

export function getIdentityProvider(): IdentityProvider {
  switch (env.IDENTITY_PROVIDER) {
    case 'fake':
      return new FakeIdentityProvider();
  }
}
