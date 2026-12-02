import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type PolicySettings = {
  passengerFullRefundHours: number;
  passengerHalfRefundHours: number;
  passengerHalfRefundPct: number;
  driverStrikeHours: number;
  driverFeeHours: number;
  driverLateCancelFeeKobo: number;
  strikesToPause: number;
  strikeWindowDays: number;
  releaseAfterMinutes: number;
  payoutMinKobo: number;
  noShowWaitMinutes: number;
  noShowRadiusM: number;
  requestExpiryMinutes: number;
  startWindowMinutes: number;
  driverNoShowAfterMinutes: number;
  autoEndAfterMinutes: number;
  unconfirmedReleaseHours: number;
  ratingWindowDays: number;
  lowRatingMax: number;
  locationStaleSeconds: number;
  boardingMaxWrong: number;
  boardingLockMinutes: number;
  problemWindowMinutes: number;
};

export async function getPolicySettings(
  db: SupabaseClient,
): Promise<PolicySettings> {
  const { data, error } = await db
    .from("policy_settings")
    .select("*")
    .eq("id", 1)
    .maybeSingle();
  if (error) throw new Error(`policy settings: ${error.message}`);
  if (!data) throw new Error("policy settings row missing");
  return {
    passengerFullRefundHours: data.passenger_full_refund_hours,
    passengerHalfRefundHours: data.passenger_half_refund_hours,
    passengerHalfRefundPct: data.passenger_half_refund_pct,
    driverStrikeHours: data.driver_strike_hours,
    driverFeeHours: data.driver_fee_hours,
    driverLateCancelFeeKobo: Number(data.driver_late_cancel_fee_kobo),
    strikesToPause: data.strikes_to_pause,
    strikeWindowDays: data.strike_window_days,
    releaseAfterMinutes: data.release_after_minutes,
    payoutMinKobo: Number(data.payout_min_kobo),
    noShowWaitMinutes: data.no_show_wait_minutes,
    noShowRadiusM: data.no_show_radius_m,
    requestExpiryMinutes: data.request_expiry_minutes,
    startWindowMinutes: data.start_window_minutes,
    driverNoShowAfterMinutes: data.driver_no_show_after_minutes,
    autoEndAfterMinutes: data.auto_end_after_minutes,
    unconfirmedReleaseHours: data.unconfirmed_release_hours,
    ratingWindowDays: data.rating_window_days,
    lowRatingMax: data.low_rating_max,
    locationStaleSeconds: data.location_stale_seconds,
    boardingMaxWrong: data.boarding_max_wrong,
    boardingLockMinutes: data.boarding_lock_minutes,
    problemWindowMinutes: data.problem_window_minutes,
  };
}
