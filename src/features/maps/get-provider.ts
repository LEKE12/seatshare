import 'server-only';
import { env } from '@/lib/env';
import { FakeMapsProvider } from './fake-provider';
import type { MapsProvider } from './provider';

export function getMapsProvider(): MapsProvider {
  switch (env.MAPS_PROVIDER) {
    case 'fake':
      return new FakeMapsProvider();
  }
}
