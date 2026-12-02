import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export const LOCATION_MIN_INTERVAL_SECONDS = 10;

/** Stores the driver's position. Updates less than 10 s after the stored one are ignored (still ok). */
export async function updateLocation(
  deps: { db: SupabaseClient; now?: () => Date },
  driverId: string,
  instanceId: string,
  p: { lat: number; lng: number; accuracyM: number },
): Promise<{ ok: boolean }> {
  const now = (deps.now ?? (() => new Date()))();
  if (
    !Number.isFinite(p.lat) ||
    !Number.isFinite(p.lng) ||
    p.lat < -90 ||
    p.lat > 90 ||
    p.lng < -180 ||
    p.lng > 180
  )
    return { ok: false };
  const accuracy =
    Number.isFinite(p.accuracyM) && p.accuracyM >= 0
      ? Math.round(p.accuracyM)
      : null;
  const { error } = await deps.db.rpc("record_location", {
    p_instance: instanceId,
    p_driver: driverId,
    p_lat: p.lat,
    p_lng: p.lng,
    p_accuracy: accuracy as number,
    p_now: now.toISOString(),
    p_min_seconds: LOCATION_MIN_INTERVAL_SECONDS,
  });
  return { ok: !error };
}
