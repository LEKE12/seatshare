export type Place = { id: string; name: string; lat: number; lng: number };
/** A search suggestion: enough to show and choose. Coordinates come from getPlace once a place is used. */
export type PlaceSuggestion = { id: string; name: string };
export type Leg = { distanceM: number; durationS: number };

export interface MapsProvider {
  readonly name: string;
  /** At most 8 suggestions (id and name only, so no per-result details lookup). */
  searchPlaces(query: string): Promise<PlaceSuggestion[]>;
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
