import 'server-only';
import { MapsError, type Leg, type MapsProvider, type Place, type PlaceSuggestion } from './provider';

const PLACES = 'https://places.googleapis.com/v1';
const ROUTES = 'https://routes.googleapis.com/directions/v2:computeRoutes';
const TIMEOUT_MS = 15_000;
const MAX_RESULTS = 8;
const MIN_QUERY = 2;
const CACHE_TTL_MS = 5 * 60_000;
const CACHE_MAX = 500;
const LAGOS = { latitude: 6.5244, longitude: 3.3792 };

/** Small LRU with a TTL. Map insertion order is the recency order. */
class TtlCache<V> {
  private readonly m = new Map<string, { v: V; at: number }>();
  constructor(private readonly now: () => number) {}
  get(k: string): V | undefined {
    const e = this.m.get(k);
    if (!e) return undefined;
    if (this.now() - e.at > CACHE_TTL_MS) {
      this.m.delete(k);
      return undefined;
    }
    this.m.delete(k);
    this.m.set(k, e);
    return e.v;
  }
  set(k: string, v: V): void {
    this.m.delete(k);
    this.m.set(k, { v, at: this.now() });
    if (this.m.size > CACHE_MAX) this.m.delete(this.m.keys().next().value!);
  }
}

type Reply = { http: number; body: unknown };

const rec = (v: unknown): Record<string, unknown> | null =>
  v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export class GoogleMapsProvider implements MapsProvider {
  readonly name = 'google';
  private readonly searches: TtlCache<PlaceSuggestion[]>;
  /** null caches an unknown id (404), so a bad id in a URL costs one lookup per TTL. */
  private readonly places: TtlCache<Place | null>;

  constructor(private readonly serverKey: string, opts: { now?: () => number } = {}) {
    const now = opts.now ?? Date.now;
    this.searches = new TtlCache(now);
    this.places = new TtlCache(now);
  }

  /**
   * One request with a 15 s timeout. Throws MapsError on a network error, timeout, non-2xx (except `allow`) or an
   * unreadable body. Logs the endpoint label and status only: never the key, the URL query or the body.
   */
  private async call(label: string, url: string, init: { method: 'GET' | 'POST'; fieldMask?: string; body?: unknown }, allow: number[] = []): Promise<Reply> {
    let res: Response;
    try {
      res = await fetch(url, {
        method: init.method,
        headers: {
          'X-Goog-Api-Key': this.serverKey,
          ...(init.fieldMask ? { 'X-Goog-FieldMask': init.fieldMask } : {}),
          ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body ? JSON.stringify(init.body) : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: 'no-store',
      });
    } catch (e) {
      const kind = e instanceof Error && e.name === 'TimeoutError' ? 'timeout' : 'network error';
      console.warn(`google maps ${label}: ${kind}`);
      throw new MapsError(`${label}: ${kind}`);
    }
    if (allow.includes(res.status)) return { http: res.status, body: null };
    if (!res.ok) {
      console.warn(`google maps ${label}: HTTP ${res.status}`);
      throw new MapsError(`${label}: HTTP ${res.status}`);
    }
    try {
      return { http: res.status, body: await res.json() };
    } catch {
      console.warn(`google maps ${label}: malformed body`);
      throw new MapsError(`${label}: malformed body`);
    }
  }

  /**
   * Autocomplete only: id and name come from the reply, so a search is one billed request. Coordinates are fetched
   * by getPlace when a place is actually used. A failure gives [] (callers treat that as "no matches").
   */
  async searchPlaces(query: string): Promise<PlaceSuggestion[]> {
    const input = query.trim();
    if (input.length < MIN_QUERY) return [];
    const key = input.toLowerCase();
    const hit = this.searches.get(key);
    if (hit) return [...hit];
    let found: PlaceSuggestion[];
    try {
      const { body } = await this.call('POST places:autocomplete', `${PLACES}/places:autocomplete`, {
        method: 'POST',
        body: { input, includedRegionCodes: ['ng'], locationBias: { circle: { center: LAGOS, radius: 50000 } } },
      });
      const suggestions = rec(body)?.suggestions;
      if (suggestions === undefined) found = [];
      else if (!Array.isArray(suggestions)) throw new MapsError('autocomplete: malformed body');
      else {
        found = suggestions
          .map((s): PlaceSuggestion | null => {
            const p = rec(rec(s)?.placePrediction);
            const id = p?.placeId;
            const name = rec(rec(rec(p?.structuredFormat)?.mainText))?.text ?? rec(p?.text)?.text;
            return typeof id === 'string' && id.length > 0 && typeof name === 'string' && name.length > 0 ? { id, name } : null;
          })
          .filter((p): p is PlaceSuggestion => p !== null)
          .slice(0, MAX_RESULTS);
      }
    } catch (e) {
      if (e instanceof MapsError) return [];
      throw e;
    }
    this.searches.set(key, [...found]);
    return found;
  }

  /** Null for an unknown id (cached), and also when Google fails (logged; a failure is never cached). */
  async getPlace(id: string): Promise<Place | null> {
    const hit = this.places.get(id);
    if (hit !== undefined) return hit;
    try {
      const { http, body } = await this.call('GET places/{id}', `${PLACES}/places/${encodeURIComponent(id)}`, {
        method: 'GET',
        fieldMask: 'id,displayName,location',
      }, [404]);
      if (http === 404) {
        this.places.set(id, null);
        return null;
      }
      const r = rec(body);
      const loc = rec(r?.location);
      const name = rec(r?.displayName)?.text;
      const lat = num(loc?.latitude);
      const lng = num(loc?.longitude);
      if (typeof r?.id !== 'string' || typeof name !== 'string' || lat === null || lng === null) {
        console.warn('google maps GET places/{id}: malformed body');
        return null;
      }
      const place: Place = { id: r.id, name, lat, lng };
      this.places.set(id, place);
      return place;
    } catch (e) {
      if (e instanceof MapsError) return null;
      throw e;
    }
  }

  /** One Leg per consecutive pair. Throws MapsError on any failure: price and posting depend on real distances. */
  async route(points: Array<{ lat: number; lng: number }>): Promise<Leg[]> {
    if (points.length < 2) return [];
    const wp = (p: { lat: number; lng: number }) => ({ location: { latLng: { latitude: p.lat, longitude: p.lng } } });
    const { body } = await this.call('POST computeRoutes', ROUTES, {
      method: 'POST',
      fieldMask: 'routes.legs.distanceMeters,routes.legs.duration',
      body: {
        origin: wp(points[0]),
        destination: wp(points[points.length - 1]),
        intermediates: points.slice(1, -1).map(wp),
        travelMode: 'DRIVE',
      },
    });
    const routes = rec(body)?.routes;
    const legs = Array.isArray(routes) ? rec(routes[0])?.legs : undefined;
    if (!Array.isArray(legs) || legs.length !== points.length - 1) throw new MapsError('computeRoutes: malformed body');
    return legs.map((l) => {
      const r = rec(l);
      const distanceM = num(r?.distanceMeters ?? 0);
      const m = typeof r?.duration === 'string' ? /^(\d+(?:\.\d+)?)s$/.exec(r.duration) : null;
      if (distanceM === null || !m) throw new MapsError('computeRoutes: malformed body');
      return { distanceM, durationS: Math.round(Number(m[1])) };
    });
  }
}
