import type { SupabaseClient } from "@supabase/supabase-js";
import { displayName } from "@/features/chat/chat";

export type EarningRow = {
  date: Date;
  route: string;
  passenger: string;
  amountKobo: number;
  state: "pending" | "available" | "paid";
};

const EARNED = ["completed", "no_show", "cancelled_by_passenger"];

/**
 * pending: earned shares still inside the release window (not yet in driver_available), including the company subsidy share
 * the driver will get at release, so a subsidised ride shows its full seat price (drivers are not told a ride was subsidised).
 * available: the driver_available balance (late fees already deducted). paidOut: paid payouts.
 * A released share counts as 'paid' once a paid payout started at or after its release.
 */
export async function getDriverEarnings(
  db: SupabaseClient,
  driverId: string,
): Promise<{
  pendingKobo: number;
  availableKobo: number;
  paidOutKobo: number;
  recent: EarningRow[];
}> {
  const must = <T>(r: { data: T | null; error: { message: string } | null }): T => {
    if (r.error) throw new Error(r.error.message);
    return r.data as T;
  };
  // Totals are aggregated in SQL (no row cap); only the recent list is limited.
  const totals = must(await db.rpc("driver_earnings_totals", { p_driver: driverId })) as Array<{
    pending_kobo: number; available_kobo: number; paid_kobo: number;
  }>;
  const t = totals[0] ?? { pending_kobo: 0, available_kobo: 0, paid_kobo: 0 };
  const lastPaid = must(
    await db.from("payouts").select("created_at").eq("driver_id", driverId).eq("status", "paid")
      .order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ) as { created_at: string } | null;
  const lastPaidAt = lastPaid?.created_at ?? null;

  type B = {
    id: string; status: string; released_at: string | null; passenger_id: string;
    pickup_position: number; dropoff_position: number;
    trip_instances: { departure_at: string; trip_id: string };
  };
  const bookings = must(
    await db.from("bookings")
      .select("id, status, released_at, passenger_id, pickup_position, dropoff_position, trip_instances!inner(departure_at, trip_id, trips!inner(driver_id))")
      .eq("trip_instances.trips.driver_id", driverId)
      .in("status", EARNED)
      .order("trip_instances(departure_at)", { ascending: false })
      .order("id", { ascending: false })
      .limit(30),
  ) as unknown as B[];
  const base = {
    pendingKobo: Number(t.pending_kobo),
    availableKobo: Number(t.available_kobo),
    paidOutKobo: Number(t.paid_kobo),
  };
  if (bookings.length === 0) return { ...base, recent: [] };
  const ids = bookings.map((b) => b.id);
  const tripIds = [...new Set(bookings.map((b) => b.trip_instances.trip_id))];
  const passengerIds = [...new Set(bookings.map((b) => b.passenger_id))];
  const [payableRows, creditRows, shareRows, stops, profiles] = await Promise.all([
    db.from("ledger_entries").select("booking_id, credit_kobo, debit_kobo")
      .eq("account", "driver_payable").in("booking_id", ids),
    db.from("ledger_entries").select("booking_id, credit_kobo")
      .eq("account", "driver_available").in("booking_id", ids).gt("credit_kobo", 0),
    db.rpc("subsidy_shares", { p_bookings: ids }),
    db.from("trip_stops").select("trip_id, position, name").in("trip_id", tripIds),
    db.from("profiles").select("id, first_name, last_name").in("id", passengerIds),
  ]);
  const payable = new Map<string, number>();
  for (const r of must(payableRows) as Array<{ booking_id: string; credit_kobo: number; debit_kobo: number }>) {
    payable.set(r.booking_id, (payable.get(r.booking_id) ?? 0) + Number(r.credit_kobo) - Number(r.debit_kobo));
  }
  const released = new Map<string, number>();
  for (const r of must(creditRows) as Array<{ booking_id: string; credit_kobo: number }>) {
    released.set(r.booking_id, (released.get(r.booking_id) ?? 0) + Number(r.credit_kobo));
  }
  const share = new Map<string, number>();
  for (const r of must(shareRows) as Array<{ booking_id: string; share_kobo: number }>) {
    share.set(r.booking_id, Number(r.share_kobo));
  }
  const stopRows = must(stops) as Array<{ trip_id: string; position: number; name: string }>;
  const profileRows = must(profiles) as Array<{ id: string; first_name: string | null; last_name: string | null }>;

  const recent: EarningRow[] = [];
  for (const b of bookings) {
    const isReleased = b.released_at !== null;
    const amount = isReleased
      ? (released.get(b.id) ?? 0)
      : (payable.get(b.id) ?? 0) + (share.get(b.id) ?? 0);
    if (amount <= 0) continue;
    const stopName = (pos: number) =>
      stopRows.find((s) => s.trip_id === b.trip_instances.trip_id && s.position === pos)?.name ?? "";
    const state: EarningRow["state"] = !isReleased
      ? "pending"
      : lastPaidAt && new Date(b.released_at!).getTime() <= new Date(lastPaidAt).getTime()
        ? "paid"
        : "available";
    recent.push({
      date: new Date(b.trip_instances.departure_at),
      route: `${stopName(b.pickup_position)} → ${stopName(b.dropoff_position)}`,
      passenger: displayName(profileRows.find((p) => p.id === b.passenger_id)),
      amountKobo: amount,
      state,
    });
  }
  recent.sort((a, b) => b.date.getTime() - a.date.getTime());
  return { ...base, recent };
}
