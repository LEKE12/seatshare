export type Place = { id: string; name: string; lat: number; lng: number };
export type Leg = { distanceM: number; durationS: number };

export interface MapsProvider {
  readonly name: string;
  /** Case-insensitive substring match on name; at most 8 results. */
  searchPlaces(query: string): Promise<Place[]>;
  getPlace(id: string): Promise<Place | null>;
  /** One Leg per consecutive pair of points. */
  route(points: Array<{ lat: number; lng: number }>): Promise<Leg[]>;
}

/** A vendor maps failure (network error, timeout, non-2xx, malformed body). Carries no secrets or response bodies. */
export class MapsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MapsError';
  }
}
