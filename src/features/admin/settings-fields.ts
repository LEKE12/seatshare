// Which settings staff can edit, how they read in plain English, and how they are validated.
export type SettingsTable = 'pricing' | 'policy';
export type FieldKind = 'naira' | 'number';
export type SettingField = { key: string; label: string; kind: FieldKind; min?: number; max?: number };

const n = (key: string, label: string, _unit?: string, min = 0, max?: number): SettingField => ({ key, label, kind: 'number', min, max });
// Kobo columns are int (max about 21.4M naira); bigint columns get the same cap for simplicity.
const naira = (key: string, label: string, min = 0): SettingField => ({ key, label, kind: 'naira', min, max: 2_000_000_000 });

export const SETTINGS_FIELDS: Record<SettingsTable, SettingField[]> = {
  pricing: [
    naira('rate_per_km_kobo', 'Car fare per km (₦)', 1),
    naira('bus_fare_per_km_kobo', 'Bus fare per km (₦)', 1),
    naira('booking_fee_kobo', 'Booking fee (₦)'),
    naira('min_seat_price_kobo', 'Minimum seat price (₦)'),
    naira('rounding_kobo', 'Round prices to the nearest (₦)', 1),
    n('band_min_pct', 'Lowest price a driver can set (% of suggested)', '%', 1),
    n('band_max_pct', 'Highest price a driver can set (% of suggested)', '%', 1),
    n('search_radius_m', 'Search radius (metres)', 'metres', 1),
    n('hold_minutes', 'Hold time (minutes)', 'minutes', 1),
  ],
  policy: [
    n('passenger_full_refund_hours', 'Full refund if cancelled at least (hours before)', 'hours'),
    n('passenger_half_refund_hours', 'Part refund if cancelled at least (hours before)', 'hours'),
    n('passenger_half_refund_pct', 'Part refund amount (%)', '%', 0, 100),
    n('driver_strike_hours', 'Driver strike if cancelling within (hours of departure)', 'hours'),
    n('driver_fee_hours', 'Driver fee if cancelling within (hours of departure)', 'hours'),
    naira('driver_late_cancel_fee_kobo', 'Driver late-cancel fee (₦)'),
    n('strikes_to_pause', 'Strikes before a driver is paused', 'strikes', 1),
    n('strike_window_days', 'Strike window (days)', 'days', 1),
    n('release_after_minutes', 'Release payment after trip end (minutes)', 'minutes'),
    naira('payout_min_kobo', 'Minimum payout (₦)'),
    n('no_show_wait_minutes', 'Wait before a no-show (minutes)', 'minutes'),
    n('no_show_radius_m', 'No-show check radius (metres)', 'metres', 1),
    n('request_expiry_minutes', 'Ride request expiry (minutes)', 'minutes', 1),
    n('start_window_minutes', 'Trip start window (minutes)', 'minutes'),
    n('driver_no_show_after_minutes', 'Driver no-show after (minutes)', 'minutes'),
    n('auto_end_after_minutes', 'Auto-end trip after (minutes)', 'minutes', 1),
    n('unconfirmed_release_hours', 'Release unconfirmed seats after (hours)', 'hours'),
    n('rating_window_days', 'Rating window (days)', 'days', 1),
    n('low_rating_max', 'Highest rating counted as low (1-5)', 'stars', 1, 5),
    n('location_stale_seconds', 'Location counts as stale after (seconds)', 'seconds', 1),
    n('boarding_max_wrong', 'Wrong boarding codes allowed', 'tries', 1),
    n('boarding_lock_minutes', 'Boarding lock time (minutes)', 'minutes', 1),
    n('problem_window_minutes', 'Problem report window (minutes)', 'minutes'),
  ],
};
