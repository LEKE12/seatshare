import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "@/features/notify/notifier";
import { notify } from "@/features/notify/notify";
import { displayName } from "@/features/chat/chat";
import { formatNaira } from "@/lib/money";
import { refundedKobo } from "./refund-total";

export const NO_LONGER_WAITING = "This request is no longer waiting.";
export const NOT_YOURS = "This request isn't yours to decide.";
const GENERIC = "Something went wrong, please try again.";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type PendingRequest = {
  paymentId: string;
  passenger: string;
  rating: number | null;
  trips: number;
  route: string;
  days: Date[];
  expiresAt: Date;
};

type Row = {
  payment_id: string;
  passenger_id: string;
  pickup_position: number;
  dropoff_position: number;
  request_expires_at: string;
  trip_instances: {
    departure_at: string;
    trip_id: string;
    trips: { driver_id: string };
  };
};

/** The driver's requests that are still waiting, one entry per payment (a week or month is one request). */
export async function listPendingRequests(
  db: SupabaseClient,
  driverId: string,
  now: Date = new Date(),
): Promise<PendingRequest[]> {
  const { data } = await db
    .from("bookings")
    .select(
      "payment_id, passenger_id, pickup_position, dropoff_position, request_expires_at, trip_instances!inner(departure_at, trip_id, trips!inner(driver_id))",
    )
    .eq("status", "requested")
    .gt("request_expires_at", now.toISOString())
    .eq("trip_instances.trips.driver_id", driverId);
  const rows = (data ?? []) as unknown as Row[];
  if (rows.length === 0) return [];
  const passengerIds = [...new Set(rows.map((r) => r.passenger_id))];
  const tripIds = [...new Set(rows.map((r) => r.trip_instances.trip_id))];
  const [{ data: profiles }, { data: stops }, { data: done }] =
    await Promise.all([
      db
        .from("profiles")
        .select("id, first_name, last_name")
        .in("id", passengerIds),
      db
        .from("trip_stops")
        .select("trip_id, position, name")
        .in("trip_id", tripIds),
      db
        .from("profile_stats")
        .select("user_id, rating_avg, trips_count")
        .in("user_id", passengerIds),
    ]);
  const byPayment = new Map<string, Row[]>();
  for (const r of rows)
    byPayment.set(r.payment_id, [...(byPayment.get(r.payment_id) ?? []), r]);
  const out: PendingRequest[] = [];
  for (const [paymentId, group] of byPayment) {
    const first = group[0];
    const stop = (pos: number) =>
      (stops ?? []).find(
        (s) => s.trip_id === first.trip_instances.trip_id && s.position === pos,
      )?.name ?? "";
    const stat = (done ?? []).find((d) => d.user_id === first.passenger_id);
    out.push({
      paymentId,
      passenger: displayName(
        (profiles ?? []).find((p) => p.id === first.passenger_id),
      ),
      rating: stat?.rating_avg == null ? null : Number(stat.rating_avg),
      trips: stat?.trips_count ?? 0,
      route: `${stop(first.pickup_position)} → ${stop(first.dropoff_position)}`,
      days: group
        .map((g) => new Date(g.trip_instances.departure_at))
        .sort((a, b) => a.getTime() - b.getTime()),
      expiresAt: new Date(
        Math.min(...group.map((g) => new Date(g.request_expires_at).getTime())),
      ),
    });
  }
  return out.sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime());
}

type Deps = { db: SupabaseClient; notifier?: Notifier; now?: () => Date };

/** Approves or declines every waiting booking of a payment. Declining refunds seat + fee in full. */
export async function decideRequest(
  deps: Deps,
  driverId: string,
  paymentId: string,
  approve: boolean,
): Promise<{ ok: true; count: number } | { ok: false; message: string }> {
  if (!UUID.test(paymentId)) return { ok: false, message: NOT_YOURS };
  const now = (deps.now ?? (() => new Date()))();
  const { data, error } = await deps.db.rpc("decide_request", {
    p_payment: paymentId,
    p_driver: driverId,
    p_approve: approve,
    p_now: now.toISOString(),
  });
  if (error) {
    if (error.message.includes("NOT_YOURS"))
      return { ok: false, message: NOT_YOURS };
    console.error("decide_request failed:", error.message);
    return { ok: false, message: GENERIC };
  }
  const count = Number(data);
  if (count === 0) return { ok: false, message: NO_LONGER_WAITING };
  if (deps.notifier)
    await notifyDecision(
      { db: deps.db, notifier: deps.notifier },
      paymentId,
      approve,
      now,
    );
  return { ok: true, count };
}

/** Best effort: a notification failure never undoes the decision. */
async function notifyDecision(
  deps: { db: SupabaseClient; notifier: Notifier },
  paymentId: string,
  approve: boolean,
  now: Date,
): Promise<void> {
  try {
    const { db } = deps;
    const { data: pay } = await db
      .from("payments")
      .select("passenger_id")
      .eq("id", paymentId)
      .single();
    if (!pay) return;
    if (approve) {
      await notify(deps, pay.passenger_id, {
        kind: "request_approved",
        title: "Request accepted",
        body: "The driver accepted your request. Your seat is confirmed.",
        url: "/bookings",
      });
      return;
    }
    const { data: bs } = await db
      .from("bookings")
      .select("id")
      .eq("payment_id", paymentId)
      .eq("status", "declined")
      .eq("cancelled_at", now.toISOString());
    const refund = await refundedKobo(
      db,
      (bs ?? []).map((b) => b.id as string),
    );
    await notify(deps, pay.passenger_id, {
      kind: "request_declined",
      title: "Request declined",
      body: `The driver could not take your request. You'll get ${formatNaira(refund)} back.`,
      url: "/bookings",
    });
  } catch (e) {
    console.error("request decision notification failed:", e);
  }
}
