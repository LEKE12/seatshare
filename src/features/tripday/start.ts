import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "@/features/notify/notifier";
import { notify } from "@/features/notify/notify";
import { displayName } from "@/features/chat/chat";
import { getPolicySettings } from "@/features/policy/settings";
import { lagosTime } from "@/lib/time/lagos";

export const NOT_STARTABLE = "This trip can't be started.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function startTrip(
  deps: { db: SupabaseClient; notifier: Notifier; now?: () => Date },
  driverId: string,
  instanceId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const { db, notifier } = deps;
  const now = (deps.now ?? (() => new Date()))();
  if (!UUID.test(String(instanceId)))
    return { ok: false, message: NOT_STARTABLE };
  const { error } = await db.rpc("start_instance", {
    p_instance: instanceId,
    p_driver: driverId,
    p_now: now.toISOString(),
  });
  if (error) {
    if (error.message.includes("TOO_EARLY")) {
      const [{ data: inst }, policy] = await Promise.all([
        db
          .from("trip_instances")
          .select("departure_at")
          .eq("id", instanceId)
          .single(),
        getPolicySettings(db),
      ]);
      const opens = new Date(
        new Date(inst!.departure_at).getTime() -
          policy.startWindowMinutes * 60_000,
      );
      return {
        ok: false,
        message: `You can start this trip from ${lagosTime(opens)}.`,
      };
    }
    if (error.message.includes("NOT_STARTABLE"))
      return { ok: false, message: NOT_STARTABLE };
    console.error("start_instance failed:", error.message);
    return { ok: false, message: "Something went wrong, please try again." };
  }
  try {
    const [{ data: driver }, { data: bookings }] = await Promise.all([
      db
        .from("profiles")
        .select("first_name, last_name")
        .eq("id", driverId)
        .maybeSingle(),
      db
        .from("bookings")
        .select("id, passenger_id")
        .eq("trip_instance_id", instanceId)
        .eq("status", "confirmed"),
    ]);
    const name = displayName(driver ?? undefined);
    for (const b of bookings ?? []) {
      try {
        await notify({ db, notifier }, b.passenger_id, {
          kind: "trip_started",
          title: "Your ride has started",
          body: `${name} is on the way`,
          url: `/rides/${b.id}`,
        });
      } catch (e) {
        console.error("trip_started notification failed:", e);
      }
    }
  } catch (e) {
    console.error("trip_started notifications failed:", e);
  }
  return { ok: true };
}
