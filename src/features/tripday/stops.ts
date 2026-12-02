import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "@/features/notify/notifier";
import { getPolicySettings } from "@/features/policy/settings";
import { lagosTime } from "@/lib/time/lagos";
import { notifyTripEnded, type EndResult } from "./end";

export const GENERIC = "Something went wrong, please try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Deps = { db: SupabaseClient; notifier?: Notifier; now?: () => Date };
const nowOf = (d: Deps) => (d.now ?? (() => new Date()))();

/** Driver checks in at a stop (must be within the policy radius of it). The first arrival is kept. */
export async function arriveAtStop(
  deps: Deps,
  driverId: string,
  instanceId: string,
  position: number,
  at: { lat: number; lng: number },
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (
    !UUID.test(String(instanceId)) ||
    !Number.isInteger(position) ||
    !Number.isFinite(at.lat) ||
    !Number.isFinite(at.lng)
  )
    return { ok: false, message: GENERIC };
  const { error } = await deps.db.rpc("arrive_at_stop", {
    p_instance: instanceId,
    p_driver: driverId,
    p_position: position,
    p_lat: at.lat,
    p_lng: at.lng,
    p_now: nowOf(deps).toISOString(),
  });
  if (!error) return { ok: true };
  if (error.message.includes("TOO_FAR")) {
    const [{ data: inst }, policy] = await Promise.all([
      deps.db
        .from("trip_instances")
        .select("trip_id")
        .eq("id", instanceId)
        .maybeSingle(),
      getPolicySettings(deps.db),
    ]);
    const { data: stop } = inst
      ? await deps.db
          .from("trip_stops")
          .select("name")
          .eq("trip_id", inst.trip_id)
          .eq("position", position)
          .maybeSingle()
      : { data: null };
    return {
      ok: false,
      message: `Move closer to ${stop?.name ?? "the stop"} to check in (within ${policy.noShowRadiusM} m).`,
    };
  }
  if (
    error.message.includes("NOT_YOURS") ||
    error.message.includes("NOT_IN_PROGRESS") ||
    error.message.includes("NO_STOP")
  )
    return { ok: false, message: "You can't check in at this stop." };
  console.error("arrive_at_stop failed:", error.message);
  return { ok: false, message: GENERIC };
}

/** Marks a confirmed passenger as a no-show once the driver has waited at their pickup for the policy wait. */
export async function markNoShow(
  deps: Deps,
  driverId: string,
  bookingId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!UUID.test(String(bookingId))) return { ok: false, message: GENERIC };
  const { error } = await deps.db.rpc("mark_no_show", {
    p_booking: bookingId,
    p_driver: driverId,
    p_now: nowOf(deps).toISOString(),
  });
  if (!error) return { ok: true };
  if (error.message.includes("TOO_SOON")) {
    const { data: b } = await deps.db
      .from("bookings")
      .select("trip_instance_id, pickup_position")
      .eq("id", bookingId)
      .single();
    const [{ data: arr }, policy] = await Promise.all([
      deps.db
        .from("instance_stop_arrivals")
        .select("arrived_at")
        .eq("instance_id", b!.trip_instance_id)
        .eq("position", b!.pickup_position)
        .single(),
      getPolicySettings(deps.db),
    ]);
    const from = new Date(
      new Date(arr!.arrived_at).getTime() + policy.noShowWaitMinutes * 60_000,
    );
    return {
      ok: false,
      message: `You can mark a no-show from ${lagosTime(from)}.`,
    };
  }
  if (error.message.includes("NOT_ARRIVED"))
    return {
      ok: false,
      message: "Check in at the pickup stop before marking a no-show.",
    };
  if (
    error.message.includes("NOT_YOURS") ||
    error.message.includes("NOT_CONFIRMED") ||
    error.message.includes("NOT_IN_PROGRESS")
  )
    return { ok: false, message: "This passenger can't be marked as a no-show." };
  console.error("mark_no_show failed:", error.message);
  return { ok: false, message: GENERIC };
}

/** Boarded -> completed. Dropping the last passenger (none left boarded or confirmed) ends the trip. */
export async function dropOff(
  deps: Deps,
  driverId: string,
  bookingId: string,
): Promise<{ ok: boolean; ended?: boolean }> {
  if (!UUID.test(String(bookingId))) return { ok: false };
  const { data, error } = await deps.db.rpc("drop_off", {
    p_booking: bookingId,
    p_driver: driverId,
    p_now: nowOf(deps).toISOString(),
  });
  if (error) {
    if (!/NOT_YOURS|NOT_IN_PROGRESS|NOT_BOARDED/.test(error.message))
      console.error("drop_off failed:", error.message);
    return { ok: false };
  }
  const r = data as unknown as { ended: boolean; end: EndResult | null };
  if (r.ended && r.end && deps.notifier)
    await notifyTripEnded(
      { db: deps.db, notifier: deps.notifier },
      r.end,
    );
  return { ok: true, ended: r.ended };
}
