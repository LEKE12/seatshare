'use server';

import { getMapsProvider } from '@/features/maps/get-provider';

export type PlaceOption = { id: string; name: string };

/** Searching is open to anyone, so no sign-in is required. */
export async function searchPlacesPublicAction(query: string): Promise<PlaceOption[]> {
  const places = await getMapsProvider().searchPlaces(String(query).slice(0, 80));
  return places.map((p) => ({ id: p.id, name: p.name }));
}
