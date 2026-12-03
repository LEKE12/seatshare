import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PricingSettings } from './pricing';

export async function getPricingSettings(db: SupabaseClient): Promise<PricingSettings> {
  const { data, error } = await db.from('pricing_settings').select('*').eq('id', 1).maybeSingle();
  if (error) throw new Error(`pricing settings: ${error.message}`);
  if (!data) throw new Error('pricing settings row missing');
  return {
    ratePerKmKobo: data.rate_per_km_kobo,
    bandMinPct: data.band_min_pct,
    bandMaxPct: data.band_max_pct,
    roundingKobo: data.rounding_kobo,
    minSeatPriceKobo: data.min_seat_price_kobo,
    bookingFeeKobo: data.booking_fee_kobo,
    searchRadiusM: data.search_radius_m,
    holdMinutes: data.hold_minutes,
    busFarePerKmKobo: data.bus_fare_per_km_kobo,
  };
}
