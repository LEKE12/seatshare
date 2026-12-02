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
    for (const b of (bks ?? []) as Array<{
      id: string;
      passenger_id: string;
    }>) {
      try {
        const { data: led } = await db
          .from("ledger_entries")
          .select("credit_kobo")
          .eq("booking_id", b.id)
          .eq("account", "refund_payable");
        const refund = (led ?? []).reduce(
          (a: number, l: { credit_kobo: number }) => a + Number(l.credit_kobo),
          0,
        );
        await notify(
          { db, notifier },
          b.passenger_id,
          {
            kind: "trip_cancelled",
            title: "Ride cancelled",
            body: `Your driver is no longer available and your ride was cancelled. You'll get ${formatNaira(refund)} back.`,
            url: "/bookings",
          },
          { sms: true },
        );
      } catch (e) {
        console.error("removed-driver notification failed:", e);
      }
    }
  } catch (e) {
    console.error("removed-driver notifications failed:", e);
  }
}
