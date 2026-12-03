import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GoogleMapsProvider } from '@/features/maps/google-provider';
import { MapsError } from '@/features/maps/provider';
import { StaticMap } from '@/components/ui/static-map';
import { parseEnv } from '@/lib/env';

const KEY = 'AIza-server-secret';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown; signal: unknown };
let calls: Call[];
let handler: (url: string, init: RequestInit) => Response | Promise<Response>;

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string | URL, init: RequestInit = {}) => {
    calls.push({
      method: init.method ?? 'GET',
      url: String(url),
      headers: Object.fromEntries(new Headers(init.headers).entries()),
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
      signal: init.signal,
    });
    return handler(String(url), init);
  }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const suggestion = (id: string, text: string) => ({ placePrediction: { placeId: id, text: { text } } });
const details = (id: string) => ({ id, displayName: { text: `Name ${id}` }, location: { latitude: 6.5, longitude: 3.4 } });

describe('GoogleMapsProvider.searchPlaces', () => {
  it('returns [] with no fetch for empty and 1-character queries', async () => {
    const p = new GoogleMapsProvider(KEY);
    expect(await p.searchPlaces('')).toEqual([]);
    expect(await p.searchPlaces('  a ')).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('returns [] for zero results (no suggestions key)', async () => {
    handler = () => json({});
    expect(await new GoogleMapsProvider(KEY).searchPlaces('zz')).toEqual([]);
  });

  it('returns id and name from the autocomplete reply alone, with no Place Details call', async () => {
    handler = (url) => {
      if (!url.includes(':autocomplete')) throw new Error(`unexpected ${url}`);
      return json({
        suggestions: [
          { placePrediction: { placeId: 'p1', text: { text: 'Yaba, Lagos, Nigeria' }, structuredFormat: { mainText: { text: 'Yaba' } } } },
          suggestion('p2', 'Two'),
        ],
      });
    };
    const out = await new GoogleMapsProvider(KEY).searchPlaces('  Yaba ');
    expect(out).toEqual([{ id: 'p1', name: 'Yaba' }, { id: 'p2', name: 'Two' }]);
    expect(calls).toHaveLength(1);
    const auto = calls[0];
    expect(auto.method).toBe('POST');
    expect(auto.url).toBe('https://places.googleapis.com/v1/places:autocomplete');
    expect(auto.headers['x-goog-api-key']).toBe(KEY);
    expect(auto.body).toEqual({
      input: 'Yaba',
      includedRegionCodes: ['ng'],
      locationBias: { circle: { center: { latitude: 6.5244, longitude: 3.3792 }, radius: 50000 } },
    });
    expect(auto.signal).toBeInstanceOf(AbortSignal);
    expect(calls.some((c) => c.url.includes('/places/'))).toBe(false);
  });

  it('returns at most 8 results, from one request', async () => {
    handler = () => json({ suggestions: Array.from({ length: 12 }, (_, i) => suggestion(`p${i}`, `P${i}`)) });
    const out = await new GoogleMapsProvider(KEY).searchPlaces('lekki');
    expect(out).toHaveLength(8);
    expect(calls).toHaveLength(1);
  });

  it('skips suggestions without a place prediction (query predictions) or without a name', async () => {
    handler = () => json({ suggestions: [{ queryPrediction: { text: { text: 'x' } } }, { placePrediction: { placeId: 'p0' } }, suggestion('p1', 'One')] });
    expect(await new GoogleMapsProvider(KEY).searchPlaces('ab')).toEqual([{ id: 'p1', name: 'One' }]);
  });

  it('degrades to [] on a 500, a network error or a malformed body, never leaking the key', async () => {
    const p = new GoogleMapsProvider(KEY);
    handler = () => json({ error: { message: 'boom' } }, 500);
    expect(await p.searchPlaces('aa')).toEqual([]);
    handler = () => { throw new Error('socket hang up'); };
    expect(await p.searchPlaces('bb')).toEqual([]);
    handler = () => new Response('<html>', { status: 200 });
    expect(await p.searchPlaces('cc')).toEqual([]);
    const logged = JSON.stringify(vi.mocked(console.warn).mock.calls);
    expect(logged).toContain('500');
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain('boom');
  });
});

describe('GoogleMapsProvider.getPlace', () => {
  it('maps details to a Place', async () => {
    handler = () => json(details('abc'));
    expect(await new GoogleMapsProvider(KEY).getPlace('abc')).toEqual({ id: 'abc', name: 'Name abc', lat: 6.5, lng: 3.4 });
  });

  it('returns null on 404 and on failures', async () => {
    const p = new GoogleMapsProvider(KEY);
    handler = () => json({ error: {} }, 404);
    expect(await p.getPlace('nope')).toBeNull();
    handler = () => json({}, 503);
    expect(await p.getPlace('down')).toBeNull();
    handler = () => json({ id: 'x' });
    expect(await p.getPlace('bad')).toBeNull();
  });

  it('encodes the id in the path', async () => {
    handler = () => json({}, 404);
    await new GoogleMapsProvider(KEY).getPlace('a/b?c');
    expect(calls[0].url).toBe('https://places.googleapis.com/v1/places/a%2Fb%3Fc');
  });
});

describe('GoogleMapsProvider cache', () => {
  it('serves repeat searches and details from cache, normalising the query', async () => {
    handler = (url) =>
      url.includes(':autocomplete') ? json({ suggestions: [suggestion('p1', 'One')] }) : json(details('p1'));
    const p = new GoogleMapsProvider(KEY);
    await p.searchPlaces('Yaba');
    expect(calls).toHaveLength(1);
    await p.searchPlaces('  yaba  ');
    expect(calls).toHaveLength(1);
    await p.getPlace('p1');
    await p.getPlace('p1');
    expect(calls).toHaveLength(2);
  });

  it('caches an unknown id (404), so repeated lookups of a bad id cost one call', async () => {
    handler = () => json({ error: {} }, 404);
    const p = new GoogleMapsProvider(KEY);
    expect(await p.getPlace('nope')).toBeNull();
    expect(await p.getPlace('nope')).toBeNull();
    expect(calls).toHaveLength(1);
  });

  it('does not cache failures, and expires after 5 minutes', async () => {
    let t = 0;
    const p = new GoogleMapsProvider(KEY, { now: () => t });
    handler = () => json({}, 500);
    await p.getPlace('p1');
    handler = () => json(details('p1'));
    await p.getPlace('p1');
    expect(calls).toHaveLength(2);
    await p.getPlace('p1');
    expect(calls).toHaveLength(2);
    t = 5 * 60_000 + 1;
    await p.getPlace('p1');
    expect(calls).toHaveLength(3);
  });

  it('holds at most 500 entries, evicting the least recently used', async () => {
    handler = (url) => json(details(url.split('/').pop()!));
    const p = new GoogleMapsProvider(KEY);
    for (let i = 0; i < 501; i++) await p.getPlace(`id${i}`);
    expect(calls).toHaveLength(501);
    await p.getPlace('id500');
    expect(calls).toHaveLength(501);
    await p.getPlace('id0');
    expect(calls).toHaveLength(502);
  });
});

describe('GoogleMapsProvider.route', () => {
  const pts = [{ lat: 6.5, lng: 3.3 }, { lat: 6.6, lng: 3.4 }, { lat: 6.7, lng: 3.5 }];

  it('maps legs to metres and seconds and sends origin, intermediates and destination', async () => {
    handler = () => json({ routes: [{ legs: [{ distanceMeters: 1200, duration: '123s' }, { distanceMeters: 3400, duration: '456s' }] }] });
    const legs = await new GoogleMapsProvider(KEY).route(pts);
    expect(legs).toEqual([{ distanceM: 1200, durationS: 123 }, { distanceM: 3400, durationS: 456 }]);
    const c = calls[0];
    expect(c.method).toBe('POST');
    expect(c.url).toBe('https://routes.googleapis.com/directions/v2:computeRoutes');
    expect(c.headers['x-goog-api-key']).toBe(KEY);
    expect(c.headers['x-goog-fieldmask']).toBe('routes.legs.distanceMeters,routes.legs.duration');
    expect(c.body).toEqual({
      origin: { location: { latLng: { latitude: 6.5, longitude: 3.3 } } },
      destination: { location: { latLng: { latitude: 6.7, longitude: 3.5 } } },
      intermediates: [{ location: { latLng: { latitude: 6.6, longitude: 3.4 } } }],
      travelMode: 'DRIVE',
    });
    expect(c.signal).toBeInstanceOf(AbortSignal);
  });

  it('returns [] for fewer than two points without a call', async () => {
    expect(await new GoogleMapsProvider(KEY).route([pts[0]])).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('throws MapsError on a 500, a network error, a wrong leg count and a malformed body', async () => {
    const p = new GoogleMapsProvider(KEY);
    handler = () => json({}, 500);
    await expect(p.route(pts)).rejects.toBeInstanceOf(MapsError);
    handler = () => { throw new Error('boom'); };
    await expect(p.route(pts)).rejects.toBeInstanceOf(MapsError);
    handler = () => json({ routes: [{ legs: [{ distanceMeters: 1, duration: '1s' }] }] });
    await expect(p.route(pts)).rejects.toBeInstanceOf(MapsError);
    handler = () => json({ routes: [{ legs: [{ distanceMeters: 1, duration: 'soon' }, { distanceMeters: 1, duration: '1s' }] }] });
    await expect(p.route(pts)).rejects.toBeInstanceOf(MapsError);
    handler = () => json({});
    await expect(p.route(pts)).rejects.toBeInstanceOf(MapsError);
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(KEY);
  });
});

describe('StaticMap', () => {
  it('renders nothing without a browser key', () => {
    expect(renderToStaticMarkup(createElement(StaticMap, { lat: 6.5, lng: 3.4 }))).toBe('');
    expect(renderToStaticMarkup(createElement(StaticMap, { lat: 6.5, lng: 3.4, apiKey: '' }))).toBe('');
  });

  it('renders a Static Maps image with the key, centre, zoom, size, scale and marker', () => {
    const html = renderToStaticMarkup(createElement(StaticMap, { lat: 6.5, lng: 3.4, apiKey: 'BROWSER' }));
    expect(html).toContain('<img');
    const src = /src="([^"]+)"/.exec(html)![1].replace(/&amp;/g, '&');
    const u = new URL(src);
    expect(u.origin + u.pathname).toBe('https://maps.googleapis.com/maps/api/staticmap');
    expect(u.searchParams.get('center')).toBe('6.5,3.4');
    expect(u.searchParams.get('zoom')).toBe('15');
    expect(u.searchParams.get('size')).toBe('600x300');
    expect(u.searchParams.get('scale')).toBe('2');
    expect(u.searchParams.get('markers')).toBe('6.5,3.4');
    expect(u.searchParams.get('key')).toBe('BROWSER');
    expect(html).toMatch(/referrerpolicy="origin"/i);
    expect(html).toMatch(/alt="[^"]+"/);
  });
});

describe('env', () => {
  const base = {
    NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 's',
    NIN_HASH_SECRET: 'x'.repeat(16), PAYMENT_SECRET_KEY: 'y'.repeat(16),
  };
  it('requires GOOGLE_MAPS_SERVER_KEY only when google is selected', () => {
    expect(() => parseEnv(base)).not.toThrow();
    expect(() => parseEnv({ ...base, MAPS_PROVIDER: 'google' })).toThrow(/GOOGLE_MAPS_SERVER_KEY/);
    expect(parseEnv({ ...base, MAPS_PROVIDER: 'google', GOOGLE_MAPS_SERVER_KEY: 'k' }).MAPS_PROVIDER).toBe('google');
  });
});
