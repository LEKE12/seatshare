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
 * pending: earned shares still inside the release window (not yet in driver_available).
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
  const must = <T>(r: {
    data: T | null;
    error: { message: string } | null;
  }): T => {
    if (r.error) throw new Error(r.error.message);
    return r.data as T;
  };
  const [avail, paidRows, lastPaid, payableRows, creditRows] =
    await Promise.all([
      db.rpc("driver_available_balance", { p_driver: driverId }),
      db
        .from("payouts")
        .select("amount_kobo")
        .eq("driver_id", driverId)
        .eq("status", "paid"),
      db
        .from("payouts")
        .select("created_at")
        .eq("driver_id", driverId)
        .eq("status", "paid")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      db
        .from("ledger_entries")
        .select("booking_id, credit_kobo, debit_kobo")
        .eq("driver_id", driverId)
        .eq("account", "driver_payable")
        .not("booking_id", "is", null),
      db
        .from("ledger_entries")
        .select("booking_id, credit_kobo")
        .eq("driver_id", driverId)
        .eq("account", "driver_available")
        .not("booking_id", "is", null)
        .gt("credit_kobo", 0),
    ]);
  const paidOutKobo = (must(paidRows) as Array<{ amount_kobo: number }>).reduce(
    (a, r) => a + Number(r.amount_kobo),
    0,
  );
  const lastPaidAt =
    (must(lastPaid) as { created_at: string } | null)?.created_at ?? null;

  const payable = new Map<string, number>();
  for (const r of must(payableRows) as Array<{
    booking_id: string;
    credit_kobo: number;
    debit_kobo: number;
  }>) {
    payable.set(
      r.booking_id,
      (payable.get(r.booking_id) ?? 0) +
        Number(r.credit_kobo) -
        Number(r.debit_kobo),
    );
  }
  const released = new Map<string, number>();
  for (const r of must(creditRows) as Array<{
    booking_id: string;
    credit_kobo: number;
  }>) {
    released.set(
      r.booking_id,
      (released.get(r.booking_id) ?? 0) + Number(r.credit_kobo),
    );
  }
  const ids = [...new Set([...payable.keys(), ...released.keys()])];
  if (ids.length === 0) {
    return {
      pendingKobo: 0,
      availableKobo: Number(must(avail)),
      paidOutKobo,
      recent: [],
    };
  }
  type B = {
    id: string;
    status: string;
    released_at: string | null;
    passenger_id: string;
    pickup_position: number;
    dropoff_position: number;
    trip_instances: { departure_at: string; trip_id: string };
  };
  const bookings = must(
    await db
      .from("bookings")
      .select(
        "id, status, released_at, passenger_id, pickup_position, dropoff_position, trip_instances!inner(departure_at, trip_id)",
      )
      .in("id", ids),
  ) as unknown as B[];
  const tripIds = [...new Set(bookings.map((b) => b.trip_instances.trip_id))];
  const passengerIds = [...new Set(bookings.map((b) => b.passenger_id))];
  const [stops, profiles] = await Promise.all([
    db
      .from("trip_stops")
      .select("trip_id, position, name")
      .in("trip_id", tripIds),
    db
      .from("profiles")
      .select("id, first_name, last_name")
      .in("id", passengerIds),
  ]);
  const stopRows = must(stops) as Array<{
    trip_id: string;
    position: number;
    name: string;
  }>;
  const profileRows = must(profiles) as Array<{
    id: string;
    first_name: string | null;
    last_name: string | null;
  }>;

  let pendingKobo = 0;
  const recent: EarningRow[] = [];
  for (const b of bookings) {
    if (!EARNED.includes(b.status)) continue;
    const isReleased = b.released_at !== null;
    const amount = isReleased
      ? (released.get(b.id) ?? 0)
      : (payable.get(b.id) ?? 0);
    if (amount <= 0) continue;
    if (!isReleased) pendingKobo += amount;
    const stopName = (pos: number) =>
      stopRows.find(
        (s) => s.trip_id === b.trip_instances.trip_id && s.position === pos,
      )?.name ?? "";
    const state: EarningRow["state"] = !isReleased
      ? "pending"
      : lastPaidAt &&
          new Date(b.released_at!).getTime() <= new Date(lastPaidAt).getTime()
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
  return {
    pendingKobo,
    availableKobo: Number(must(avail)),
    paidOutKobo,
    recent: recent.slice(0, 30),
  };
}
