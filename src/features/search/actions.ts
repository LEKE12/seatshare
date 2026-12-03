'use server';

import { limitedPlaceSearch, type PlaceSearchResult } from '@/features/maps/search-limit';

export type PlaceOption = { id: string; name: string };

/** Searching is open to anyone, so no sign-in is required; it is rate-limited per IP instead. */
export async function searchPlacesPublicAction(query: string): Promise<PlaceSearchResult> {
  return limitedPlaceSearch(query);
}
