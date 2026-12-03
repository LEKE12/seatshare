import 'server-only';
import { headers } from 'next/headers';
import { createRateLimiter } from '@/lib/rate-limit';
import { getMapsProvider } from './get-provider';
import type { PlaceSuggestion } from './provider';

export const PLACE_SEARCH_LIMIT_MESSAGE = 'Too many searches. Wait a minute and try again.';
const MIN_QUERY = 2;
const MAX_QUERY = 80;

/** Each place search is a billed Google request, and the public one needs no sign-in: 30 a minute per IP, shared by both actions. */
export const placeSearchLimiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

/** The caller's IP as the host's proxy reports it (Vercel sets both headers). */
async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get('x-real-ip')?.trim() || h.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
}

export type PlaceSearchResult = { places: PlaceSuggestion[]; message?: string };

/** A rate-limited place search. Queries under 2 characters cost nothing and are not counted. */
export async function limitedPlaceSearch(query: unknown): Promise<PlaceSearchResult> {
  const q = String(query ?? '').slice(0, MAX_QUERY);
  if (q.trim().length < MIN_QUERY) return { places: [] };
  if (!placeSearchLimiter.take(await clientIp())) return { places: [], message: PLACE_SEARCH_LIMIT_MESSAGE };
  const places = await getMapsProvider().searchPlaces(q);
  return { places: places.map((p) => ({ id: p.id, name: p.name })) };
}
