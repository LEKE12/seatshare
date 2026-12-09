import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { MapsProvider } from '@/features/maps/provider';
import { bookingFeeFor, type TripVisibility } from '@/features/booking/fee';
import { busSavingKobo, seatPriceKobo } from '@/features/pricing/pricing';
import { getPricingSettings } from '@/features/pricing/settings';
import { addDays, lagosLocalToUtc } from '@/lib/time/lagos';
import { isRealDate, isValidTime } from '@/features/trips/schedule';

export type SearchInput = {
  fromPlaceId: string;
  toPlaceId: string;
  date: string;
  time?: string;
  womenDriversOnly?: boolean;
  companyOnly?: boolean;
};
export type SearchResult = {
  instanceId: string;
  tripId: string;
  driverName: string;
  driverPhotoUrl: string | null;
  car: string;
  pickupName: string;
  pickupPosition: number;
  pickupAt: Date;
  dropoffName: string;
  dropoffPosition: number;
  seatsLeft: number;
  segmentM: number;
  seatPriceKobo: number;
  bookingFeeKobo: number;
  busSavingKobo: number | null;
  womenOnly: boolean;
  flags: string[];
  bookingMode: 'instant' | 'approve';
  rating: { avg: number | null; trips: number };
  visibility: TripVisibility;
  /** The trip's company, only for a viewer who is a member of it (null for everyone else). */
  companyName: string | null;
};
export type InstanceDetail = {
  result: SearchResult;
  pickupPosition: number;
  dropoffPosition: number;
  stops: Array<{ position: number; name: string; at: Date }>;
};

type Deps = { db: SupabaseClient; maps: MapsProvider; now?: () => Date };
type Row = {
  instance_id: string; trip_id: string; driver_id: string; departure_at: string;
  pickup_position: number; pickup_name: string; pickup_at: string;
  dropoff_position: number; dropoff_name: string; segment_m: number; seats_left: number;
  rate_per_km_kobo: number; women_only: boolean; no_smoking: boolean; has_ac: boolean; quiet_ride: boolean;
  rating_avg: number | string | null; trips_count: number;
  visibility: TripVisibility; company_name: string | null;
};

const PHOTO_URL_SECONDS = 600;
const WINDOW_MINUTES = 90;
const MS_PER_MIN = 60_000;

async function viewerIsVerifiedFemale(db: SupabaseClient, viewerId: string | null): Promise<boolean> {
  if (!viewerId) return false;
  const { data } = await db.from('profiles').select('gender, verification_status').eq('id', viewerId).maybeSingle();
  return data?.gender === 'female' && data.verification_status === 'verified';
}

async function toResults(db: SupabaseClient, rows: Row[]): Promise<SearchResult[]> {
  if (rows.length === 0) return [];
  const settings = await getPricingSettings(db);
  const driverIds = [...new Set(rows.map((r) => r.driver_id))];
  const tripIds = [...new Set(rows.map((r) => r.trip_id))];
  const [{ data: profiles }, { data: apps }, { data: modes }] = await Promise.all([
    db.from('profiles').select('id, first_name, last_name, photo_path').in('id', driverIds),
    db.from('driver_applications').select('user_id, make, model, colour').in('user_id', driverIds),
    db.from('trips').select('id, booking_mode').in('id', tripIds),
  ]);
  const photos = new Map<string, string | null>();
  await Promise.all(
    (profiles ?? []).map(async (p) => {
      photos.set(
        p.id,
        p.photo_path ? ((await db.storage.from('avatars').createSignedUrl(p.photo_path, PHOTO_URL_SECONDS)).data?.signedUrl ?? null) : null,
      );
    }),
  );
  return rows.map((r) => {
    const p = (profiles ?? []).find((x) => x.id === r.driver_id);
    const a = (apps ?? []).find((x) => x.user_id === r.driver_id);
    const first = (p?.first_name ?? '').trim();
    const initial = (p?.last_name ?? '').trim().charAt(0).toUpperCase();
    const bookingMode = (modes ?? []).find((m) => m.id === r.trip_id)?.booking_mode === 'approve' ? 'approve' : 'instant';
    const flags = [
      bookingMode === 'approve' && 'Driver approves each request',
      r.women_only && 'Women only',
      r.no_smoking && 'No smoking',
      r.has_ac && 'AC',
      r.quiet_ride && 'Quiet ride',
    ].filter((f): f is string => typeof f === 'string');
    const seatPrice = seatPriceKobo(r.segment_m, r.rate_per_km_kobo, settings);
    const feeKobo = bookingFeeFor(settings.bookingFeeKobo, { memberOfTripCompany: r.company_name !== null, visibility: r.visibility });
    return {
      instanceId: r.instance_id,
      tripId: r.trip_id,
      driverName: initial ? `${first} ${initial}.` : first,
      driverPhotoUrl: photos.get(r.driver_id) ?? null,
      car: [[a?.make, a?.model].filter(Boolean).join(' '), a?.colour].filter(Boolean).join(', '),
      pickupName: r.pickup_name,
      pickupPosition: r.pickup_position,
      pickupAt: new Date(r.pickup_at),
      dropoffName: r.dropoff_name,
      dropoffPosition: r.dropoff_position,
      seatsLeft: r.seats_left,
      segmentM: r.segment_m,
      seatPriceKobo: seatPrice,
      bookingFeeKobo: feeKobo,
      busSavingKobo: busSavingKobo(r.segment_m, seatPrice, feeKobo, settings),
      womenOnly: r.women_only,
      flags,
      bookingMode,
      rating: { avg: r.rating_avg === null ? null : Number(r.rating_avg), trips: r.trips_count },
      visibility: r.visibility,
      companyName: r.company_name,
    };
  });
}

export async function searchTrips(
  deps: Deps,
  viewerId: string | null,
  input: SearchInput,
): Promise<
  | {
      ok: true; results: SearchResult[]; outcome: 'found' | 'full' | 'none';
      from: { lat: number; lng: number }; to: { lat: number; lng: number };
    }
  | { ok: false; message: string }
> {
  const { db, maps } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const [from, to] = await Promise.all([maps.getPlace(String(input.fromPlaceId)), maps.getPlace(String(input.toPlaceId))]);
  if (!from || !to) return { ok: false, message: 'Choose places from the list.' };
  if (!isRealDate(input.date) || (input.time !== undefined && input.time !== '' && !isValidTime(input.time))) {
    return { ok: false, message: 'Enter a valid date and time.' };
  }

  let start: Date;
  let end: Date;
  if (input.time) {
    const at = lagosLocalToUtc(input.date, input.time).getTime();
    start = new Date(at - WINDOW_MINUTES * MS_PER_MIN);
    end = new Date(at + WINDOW_MINUTES * MS_PER_MIN);
  } else {
    start = lagosLocalToUtc(input.date, '00:00');
    end = new Date(lagosLocalToUtc(addDays(input.date, 1), '00:00').getTime() - 1); // exclusive end (timestamps have ms precision here)
  }

  const verifiedFemale = await viewerIsVerifiedFemale(db, viewerId);
  const settings = await getPricingSettings(db);
  const { data, error } = await db.rpc('search_trips', {
    p_from_lat: from.lat, p_from_lng: from.lng, p_to_lat: to.lat, p_to_lng: to.lng,
    p_window_start: start.toISOString(), p_window_end: end.toISOString(), p_radius_m: settings.searchRadiusM,
    p_viewer: viewerId as string, p_viewer_is_verified_female: verifiedFemale,
    p_women_drivers_only: verifiedFemale && input.womenDriversOnly === true, p_now: now.toISOString(),
    p_company_only: viewerId !== null && input.companyOnly === true,
  });
  if (error) return { ok: false, message: 'Something went wrong, please try again.' };
  const rows = (data ?? []) as Row[];
  const results = await toResults(db, rows.filter((r) => r.seats_left > 0));
  const outcome = results.length > 0 ? 'found' : rows.length > 0 ? 'full' : 'none';
  return { ok: true, results, outcome, from: { lat: from.lat, lng: from.lng }, to: { lat: to.lat, lng: to.lng } };
}

export async function getInstanceDetail(
  deps: Pick<Deps, 'db' | 'now'>,
  viewerId: string | null,
  instanceId: string,
  pickupPosition: number,
  dropoffPosition: number,
): Promise<InstanceDetail | null> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (!/^[0-9a-f-]{36}$/i.test(String(instanceId)) || !Number.isInteger(pickupPosition) || !Number.isInteger(dropoffPosition)) {
    return null;
  }
  const verifiedFemale = await viewerIsVerifiedFemale(db, viewerId);
  const { data, error } = await db.rpc('instance_detail', {
    p_instance: instanceId, p_pickup_position: pickupPosition, p_dropoff_position: dropoffPosition,
    p_viewer: viewerId as string, p_viewer_is_verified_female: verifiedFemale, p_now: now.toISOString(),
  });
  const row = ((data ?? []) as Row[])[0];
  if (error || !row) return null;
  const [result] = await toResults(db, [row]);
  const { data: stops } = await db
    .from('trip_stops').select('position, name, minutes_from_start').eq('trip_id', row.trip_id).order('position');
  const departure = new Date(row.departure_at).getTime();
  return {
    result,
    pickupPosition,
    dropoffPosition,
    stops: (stops ?? []).map((s) => ({ position: s.position, name: s.name, at: new Date(departure + s.minutes_from_start * MS_PER_MIN) })),
  };
}
