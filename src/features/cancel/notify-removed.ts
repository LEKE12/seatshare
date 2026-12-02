import type { SupabaseClient } from "@supabase/supabase-js";
import { notify } from "@/features/notify/notify";
import type { Notifier } from "@/features/notify/notifier";
import { formatNaira } from "@/lib/money";

type AnyDb = SupabaseClient<any, any, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Best effort: tells passengers their ride was cancelled when the driver was removed, with the refund they get. */
export async function notifyRemovedDriverPassengers(
  db: AnyDb,
  notifier: Notifier,
  driverId: string,
  at: Date,
): Promise<void> {
  try {
    const { data: trips } = await db
      .from("trips")
      .select("id")
      .eq("driver_id", driverId);
    const tripIds = (trips ?? []).map((t: { id: string }) => t.id);
    if (tripIds.length === 0) return;
    const { data: insts } = await db
      .from("trip_instances")
      .select("id, departure_at")
      .in("trip_id", tripIds)
      .eq("cancel_reason", "driver_removed")
      .eq("cancelled_at", at.toISOString());
    const instances = (insts ?? []) as Array<{
      id: string;
      departure_at: string;
    }>;
    if (instances.length === 0) return;
    const { data: bks } = await db
      .from("bookings")
      .select("id, passenger_id, trip_instance_id")
      .in(
        "trip_instance_id",
        instances.map((i) => i.id),
      )
      .eq("status", "cancelled_by_driver")
      .eq("cancelled_at", at.toISOString());
    const refunds: DriverGoneRefund[] = [];
    for (const b of (bks ?? []) as Array<{
      id: string;
      passenger_id: string;
    }>) {
      const { data: led } = await db
        .from("ledger_entries")
        .select("credit_kobo")
        .eq("booking_id", b.id)
        .eq("account", "refund_payable");
      const refund = (led ?? []).reduce(
        (a: number, l: { credit_kobo: number }) => a + Number(l.credit_kobo),
        0,
      );
      refunds.push({ passenger_id: b.passenger_id, refund_kobo: refund });
    }
    await notifyDriverGonePassengers(db, notifier, refunds);
  } catch (e) {
    console.error("removed-driver notifications failed:", e);
  }
}

export type DriverGoneRefund = { passenger_id: string; refund_kobo: number };

/**
 * Best effort: tells each passenger their ride was cancelled because the driver is no longer available (removed or
 * paused), with the refund they get. One failed notification never stops the rest.
 */
export async function notifyDriverGonePassengers(
  db: AnyDb,
  notifier: Notifier,
  refunds: DriverGoneRefund[],
): Promise<void> {
  for (const r of refunds) {
    try {
      await notify(
        { db, notifier },
        r.passenger_id,
        {
          kind: "trip_cancelled",
          title: "Ride cancelled",
          body: `Your driver is no longer available and your ride was cancelled. You'll get ${formatNaira(Number(r.refund_kobo))} back.`,
          url: "/bookings",
        },
        { sms: true },
      );
    } catch (e) {
      console.error("driver-unavailable notification failed:", e);
    }
  }
}
