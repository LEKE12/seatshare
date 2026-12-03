import 'server-only';
import { LAGOS_PLACES } from './places';
import type { Leg, MapsProvider, Place, PlaceSuggestion } from './provider';

const PLACES_BY_ID = new Map<string, Place>(LAGOS_PLACES.map((p) => [p.id, p]));
const EARTH_RADIUS_M = 6_371_000;
const ROAD_FACTOR = 1.3;
const SPEED_MPS = 20_000 / 3600;

function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

export class FakeMapsProvider implements MapsProvider {
  readonly name = 'fake';

  /** Case-insensitive substring match on name; at most 8 results. */
  async searchPlaces(query: string): Promise<PlaceSuggestion[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return LAGOS_PLACES.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 8).map((p) => ({ id: p.id, name: p.name }));
  }

  async getPlace(id: string): Promise<Place | null> {
    return PLACES_BY_ID.get(id) ?? null;
  }

  async route(points: Array<{ lat: number; lng: number }>): Promise<Leg[]> {
    const legs: Leg[] = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const distanceM = Math.round(haversineM(points[i], points[i + 1]) * ROAD_FACTOR);
      legs.push({ distanceM, durationS: Math.round(distanceM / SPEED_MPS) });
    }
    return legs;
  }
}
