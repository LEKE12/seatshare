'use server';

import { redirect } from 'next/navigation';
import { requireActive, requireUser } from '@/lib/auth/guards';
import { createAdminSupabase } from '@/lib/supabase/admin';
import { getMapsProvider } from '@/features/maps/get-provider';
import { seatPriceKobo } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { formatNaira } from '@/lib/money';
import { postTrip, type NewTripInput } from './post-trip';
import { codeForMessage } from './messages';

export type PlaceOption = { id: string; name: string };

export async function searchPlacesAction(query: string): Promise<PlaceOption[]> {
  await requireUser();
  const places = await getMapsProvider().searchPlaces(String(query).slice(0, 80));
  return places.map((p) => ({ id: p.id, name: p.name }));
}

/** "{first}→{last} ≈ ₦X per seat" for the live example in the form; null when it can't be worked out. */
export async function previewSeatPriceAction(placeIds: string[], ratePerKmKobo: number): Promise<string | null> {
  await requireUser();
  if (!Array.isArray(placeIds) || placeIds.length < 2 || placeIds.length > 6 || !Number.isInteger(ratePerKmKobo)) return null;
  const maps = getMapsProvider();
  const places = await Promise.all(placeIds.map((id) => maps.getPlace(String(id))));
  if (places.some((p) => !p)) return null;
  const legs = await maps.route(places.map((p) => ({ lat: p!.lat, lng: p!.lng })));
  const meters = legs.reduce((sum, l) => sum + l.distanceM, 0);
  const price = seatPriceKobo(meters, ratePerKmKobo, await getPricingSettings(createAdminSupabase()));
  return `${places[0]!.name}→${places[places.length - 1]!.name} ≈ ${formatNaira(price)} per seat`;
}

const text = (f: FormData, k: string) => String(f.get(k) ?? '');

export async function createTripAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const kind = text(formData, 'kind') === 'one_off' ? 'one_off' : 'repeating';
  const input: NewTripInput = {
    kind,
    placeIds: formData.getAll('placeId').map(String),
    departureTime: text(formData, 'departureTime'),
    oneOffDate: kind === 'one_off' ? text(formData, 'oneOffDate') : undefined,
    daysOfWeek: kind === 'repeating' ? formData.getAll('day').map(Number) : undefined,
    startDate: kind === 'repeating' ? text(formData, 'startDate') : undefined,
    endDate: kind === 'repeating' ? text(formData, 'endDate') || null : undefined,
    seatsOffered: Number(text(formData, 'seatsOffered')),
    ratePerKmKobo: Math.round(Number(text(formData, 'ratePerKmNaira')) * 100),
    womenOnly: formData.get('womenOnly') === 'on',
    noSmoking: formData.get('noSmoking') === 'on',
    hasAc: formData.get('hasAc') === 'on',
    quietRide: formData.get('quietRide') === 'on',
    bookingMode: text(formData, 'bookingMode') === 'approve' ? 'approve' : 'instant',
    visibility: ({ group: 'group', both: 'both' } as const)[text(formData, 'visibility') as 'group' | 'both'] ?? 'public',
  };
  if (!Number.isFinite(input.ratePerKmKobo)) input.ratePerKmKobo = 0;
  const result = await postTrip({ db: createAdminSupabase(), maps: getMapsProvider() }, userId, input);
  if (!result.ok) redirect(`/drive/new?error=${codeForMessage(result.message)}`);
  redirect('/drive?posted=1');
}
