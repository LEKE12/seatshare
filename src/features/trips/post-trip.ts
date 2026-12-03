import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MapsProvider, Place } from '@/features/maps/provider';
import { isRateAllowed, rateBand } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { formatNaira } from '@/lib/money';
import { addDays, lagosDate, lagosLocalToUtc } from '@/lib/time/lagos';
import { GENERATE_DAYS_AHEAD, departuresFor, isRealDate, isValidTime } from './schedule';
import { getMembership } from '@/features/companies/queries';
import { canPostTrips } from './queries';

export { generateInstances } from './generate';

export type NewTripInput = {
  kind: 'one_off' | 'repeating';
  placeIds: string[];
  departureTime: string;
  oneOffDate?: string;
  daysOfWeek?: number[];
  startDate?: string;
  endDate?: string | null;
  seatsOffered: number;
  ratePerKmKobo: number;
  womenOnly: boolean;
  noSmoking: boolean;
  hasAc: boolean;
  quietRide: boolean;
  bookingMode?: 'instant' | 'approve';
  visibility?: 'public' | 'group' | 'both';
};
export type PostTripResult = { ok: true; tripId: string } | { ok: false; message: string };

const GENERIC = 'Something went wrong, please try again.';
const fail = (message: string): PostTripResult => ({ ok: false, message });

export async function postTrip(
  deps: { db: SupabaseClient; maps: MapsProvider; now?: () => Date },
  driverId: string,
  input: NewTripInput,
): Promise<PostTripResult> {
  const { db, maps } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const today = lagosDate(now);

  const driver = await canPostTrips(db, driverId);
  if (!driver.ok) return fail(driver.message);

  const ids = Array.isArray(input.placeIds) ? input.placeIds : [];
  if (ids.length < 2 || ids.length > 6 || new Set(ids).size !== ids.length) return fail('Choose 2 to 6 different stops.');
  const places = await Promise.all(ids.map((id) => maps.getPlace(id)));
  if (places.some((p) => !p)) return fail('Choose 2 to 6 different stops.');

  if (!isValidTime(input.departureTime)) return fail('Enter a departure time like 06:45.');

  if (input.kind === 'one_off') {
    if (!isRealDate(input.oneOffDate) || input.oneOffDate < today || input.oneOffDate > addDays(today, 60)) {
      return fail('Choose a date within the next 60 days.');
    }
    if (lagosLocalToUtc(input.oneOffDate, input.departureTime).getTime() <= now.getTime()) {
      return fail('Choose a departure time later today.');
    }
  } else if (input.kind === 'repeating') {
    const days = input.daysOfWeek;
    if (!days?.length || !days.every((d) => Number.isInteger(d) && d >= 1 && d <= 7)) return fail('Choose at least one day.');
    if (!isRealDate(input.startDate) || input.startDate < today) return fail('Choose a start date from today onwards.');
    if (input.endDate != null && (!isRealDate(input.endDate) || input.endDate < input.startDate)) {
      return fail('End date must be after the start date.');
    }
  } else {
    return fail(GENERIC);
  }

  if (input.bookingMode !== undefined && input.bookingMode !== 'instant' && input.bookingMode !== 'approve') return fail(GENERIC);

  if (input.visibility !== undefined && !['public', 'group', 'both'].includes(input.visibility)) return fail(GENERIC);
  const visibility = input.visibility ?? 'public';
  let companyId: string | null = null;
  if (visibility !== 'public') {
    const membership = await getMembership(db, driverId);
    if (!membership) return fail('Only company members can post company trips.');
    companyId = membership.companyId;
  }

  const maxSeats = driver.vehicleSeats - 1;
  if (!Number.isInteger(input.seatsOffered) || input.seatsOffered < 1 || input.seatsOffered > maxSeats) {
    return fail(`You can offer at most ${maxSeats} seats.`);
  }

  try {
    const settings = await getPricingSettings(db);
    if (!isRateAllowed(input.ratePerKmKobo, settings)) {
      const { minKobo, maxKobo } = rateBand(settings);
      return fail(`Price must be between ${formatNaira(minKobo)} and ${formatNaira(maxKobo)} per km.`);
    }
    if (input.womenOnly && driver.gender !== 'female') return fail('Only women drivers can offer women-only rides.');

    const stopsPlaces = places as Place[];
    const legs = await maps.route(stopsPlaces.map((p) => ({ lat: p.lat, lng: p.lng })));
    if (legs.length !== stopsPlaces.length - 1) throw new Error('route returned the wrong number of legs');
    let km = 0;
    let secs = 0;
    const stops = stopsPlaces.map((p, i) => {
      if (i > 0) {
        km += legs[i - 1].distanceM;
        secs += legs[i - 1].durationS;
      }
      return {
        position: i, place_id: p.id, name: p.name, lat: p.lat, lng: p.lng,
        km_from_start_m: Math.round(km), minutes_from_start: Math.round(secs / 60),
      };
    });

    const instances = departuresFor(
      {
        kind: input.kind, departureTime: input.departureTime, oneOffDate: input.oneOffDate,
        daysOfWeek: input.daysOfWeek, startDate: input.startDate, endDate: input.endDate,
      },
      today,
      GENERATE_DAYS_AHEAD,
    )
      .filter((d) => d.getTime() > now.getTime())
      .map((d) => d.toISOString());

    const payload = {
      trip: {
        driver_id: driverId, kind: input.kind, departure_time: input.departureTime,
        one_off_date: input.kind === 'one_off' ? input.oneOffDate : null,
        days_of_week: input.kind === 'repeating' ? input.daysOfWeek : null,
        start_date: input.kind === 'repeating' ? input.startDate : null,
        end_date: input.kind === 'repeating' ? (input.endDate ?? null) : null,
        seats_offered: input.seatsOffered, rate_per_km_kobo: input.ratePerKmKobo,
        women_only: input.womenOnly, no_smoking: input.noSmoking, has_ac: input.hasAc, quiet_ride: input.quietRide,
        booking_mode: input.bookingMode ?? 'instant',
        visibility, company_id: companyId,
      },
      stops,
      instances,
    };
    const { data, error } = await db.rpc('post_trip', { payload });
    if (error || !data) throw new Error(error?.message ?? 'post_trip returned nothing');
    return { ok: true, tripId: data as string };
  } catch {
    return fail(GENERIC);
  }
}
