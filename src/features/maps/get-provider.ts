import 'server-only';
import { env } from '@/lib/env';
import { FakeMapsProvider } from './fake-provider';
import { GoogleMapsProvider } from './google-provider';
import type { MapsProvider } from './provider';

// One Google instance per process so its search and place caches are shared across requests.
let google: GoogleMapsProvider | undefined;

export function getMapsProvider(): MapsProvider {
  switch (env.MAPS_PROVIDER) {
    case 'fake':
      return new FakeMapsProvider();
    case 'google':
      return (google ??= new GoogleMapsProvider(env.GOOGLE_MAPS_SERVER_KEY!));
  }
}
