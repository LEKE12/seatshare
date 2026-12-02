import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "@/features/notify/notifier";
import { notify } from "@/features/notify/notify";

// Not imported from chat.ts: that module is server-only and jobs also run from scripts.
function displayName(
  p: { first_name: string | null; last_name: string | null } | undefined,
): string {
  const first = (p?.first_name ?? "").trim();
  const initial = (p?.last_name ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

const GENERIC = "Something went wrong, please try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type EndResult = {
  instance_id: string;
  trip_id: string;
  driver_id: string;
  completed: Array<{ booking_id: string; passenger_id: string }>;
  not_boarded: Array<{ booking_id: string; passenger_id: string }>;
  requests_refunded: number;
};

/** After a trip ends: ask boarded passengers and the driver to rate; ask no-shows' bookings whether they rode. Failures are logged. */
export async function notifyTripEnded(
  deps: { db: SupabaseClient; notifier: Notifier },
  r: EndResult,
): Promise<void> {
  const { db } = deps;
  try {
    const { data: drv } = await db
      .from("profiles")
      .select("first_name, last_name")
      .eq("id", r.driver_id)
      .maybeSingle();
    const driverName = displayName(drv ?? undefined);
    for (const p of r.completed) {
      try {
        await notify(deps, p.passenger_id, {
          kind: "rate_trip",
          title: "How was your ride?",
          body: `Rate your ride with ${driverName}.`,
          url: `/rides/${p.booking_id}`,
        });
      } catch (e) {
        console.error("rate_trip notification failed:", e);
      }
    }
    if (r.completed.length > 0) {
      try {
        await notify(deps, r.driver_id, {
          kind: "rate_trip",
          title: "Trip complete",
          body: "Rate your passengers.",
          url: `/drive/trips/${r.trip_id}`,
        });
      } catch (e) {
        console.error("rate_trip notification failed:", e);
      }
    }
    for (const p of r.not_boarded) {
      try {
        await notify(deps, p.passenger_id, {
          kind: "ride_check",
          title: "Did you ride?",
          body: `Did you ride with ${driverName}? Tell us so we can sort out your payment.`,
          url: `/rides/${p.booking_id}`,
        });
      } catch (e) {
        console.error("ride_check notification failed:", e);
      }
    }
  } catch (e) {
    console.error("trip ended notifications failed:", e);
  }
}

export async function endTrip(
  deps: { db: SupabaseClient; notifier?: Notifier; now?: () => Date },
  driverId: string,
  instanceId: string,
): Promise<
  | { ok: true; completed: number; notBoarded: number }
  | { ok: false; message: string }
> {
  if (!UUID.test(String(instanceId)))
    return { ok: false, message: "This trip can't be ended." };
  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await deps.db.rpc("end_instance", {
    p_instance: instanceId,
    p_driver: driverId,
    p_now: now.toISOString(),
  });
  if (error) {
    if (/NOT_YOURS|NOT_IN_PROGRESS/.test(error.message))
      return { ok: false, message: "This trip can't be ended." };
    console.error("end_instance failed:", error.message);
    return { ok: false, message: GENERIC };
  }
  const r = data as unknown as EndResult;
  if (deps.notifier)
    await notifyTripEnded({ db: deps.db, notifier: deps.notifier }, r);
  return { ok: true, completed: r.completed.length, notBoarded: r.not_boarded.length };
}

/** A passenger who was not confirmed boarded says whether they rode. "No" refunds seat + fee. */
export async function answerUnconfirmed(
  deps: { db: SupabaseClient; now?: () => Date },
  passengerId: string,
  bookingId: string,
  rode: boolean,
): Promise<{ ok: boolean }> {
  if (!UUID.test(String(bookingId))) return { ok: false };
  const now = (deps.now ?? (() => new Date()))();
  const { error } = await deps.db.rpc("answer_unconfirmed", {
    p_booking: bookingId,
    p_passenger: passengerId,
    p_rode: rode,
    p_now: now.toISOString(),
  });
  if (error) {
    if (!error.message.includes("NOT_ANSWERABLE"))
      console.error("answer_unconfirmed failed:", error.message);
    return { ok: false };
  }
  return { ok: true };
}
