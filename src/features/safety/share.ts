import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { env } from "@/lib/env";
import { getPolicySettings } from "@/features/policy/settings";
import { locationFreshness, type Freshness } from "@/features/tripday/freshness";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HOUR_MS = 3_600_000;
export const SHARE_UNAVAILABLE = "You can't share this ride.";

export type SharedTrip = {
  driver: string;
  car: string;
  plate: string;
  route: string;
  status: "waiting" | "on_the_way" | "ended";
  freshness: Freshness;
  /** The driver's last position, only while the trip is on the way. The link holder is who the passenger chose to see it. */
  location: { lat: number; lng: number } | null;
};

export const shareUrl = (appUrl: string, token: string) =>
  `${appUrl.replace(/\/$/, "")}/share/${token}`;

function firstAndInitial(
  p: { first_name: string | null; last_name: string | null } | null | undefined,
): string {
  const first = (p?.first_name ?? "").trim();
  const initial = (p?.last_name ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

/** The booking's token, created on first use. Only the booking's passenger, while the ride is live. */
export async function getOrCreateToken(
  db: SupabaseClient,
  bookingId: string,
): Promise<string> {
  const { data: have } = await db
    .from("share_links")
    .select("token")
    .eq("booking_id", bookingId)
    .maybeSingle();
  if (have) return have.token;
  await db
    .from("share_links")
    .upsert(
      { token: randomBytes(32).toString("base64url"), booking_id: bookingId },
      { onConflict: "booking_id", ignoreDuplicates: true },
    );
  const { data, error } = await db
    .from("share_links")
    .select("token")
    .eq("booking_id", bookingId)
    .single();
  if (error || !data) throw new Error("share link unavailable");
  return data.token;
}

export async function createShareLink(
  deps: { db: SupabaseClient; appUrl?: string },
  passengerId: string,
  bookingId: string,
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const { db } = deps;
  if (!UUID.test(String(bookingId))) return { ok: false, message: SHARE_UNAVAILABLE };
  const { data: b } = await db
    .from("bookings")
    .select("passenger_id, status")
    .eq("id", bookingId)
    .maybeSingle();
  if (!b || b.passenger_id !== passengerId || !["confirmed", "boarded"].includes(b.status))
    return { ok: false, message: SHARE_UNAVAILABLE };
  try {
    const token = await getOrCreateToken(db, bookingId);
    return { ok: true, url: shareUrl(deps.appUrl ?? env.APP_URL, token) };
  } catch {
    return { ok: false, message: SHARE_UNAVAILABLE };
  }
}

/** Public, token-gated read. Null for unknown tokens, cancelled trips and trips that ended over an hour ago. */
export async function readShareLink(
  db: SupabaseClient,
  token: string,
  now: Date,
): Promise<SharedTrip | null> {
  if (!TOKEN.test(String(token))) return null;
  const { data: link } = await db
    .from("share_links")
    .select(
      "bookings!inner(status, dropped_at, trip_instance_id, trip_instances!inner(trip_id, status, ended_at, trips!inner(driver_id)))",
    )
    .eq("token", token)
    .maybeSingle();
  if (!link) return null;
  const b = link.bookings as unknown as {
    status: string;
    dropped_at: string | null;
    trip_instance_id: string;
    trip_instances: {
      trip_id: string;
      status: string;
      ended_at: string | null;
      trips: { driver_id: string };
    };
  };
  const inst = b.trip_instances;
  if (inst.status === "cancelled") return null;
  // Only a passenger still on the trip (or just dropped off) keeps a working link.
  const rode = b.status === "completed";
  if (b.status !== "confirmed" && b.status !== "boarded" && !rode) return null;
  const since = rode ? (b.dropped_at ?? inst.ended_at) : inst.status === "completed" ? inst.ended_at : null;
  if (since && now.getTime() - new Date(since).getTime() > HOUR_MS) return null;
  const [policy, { data: driver }, { data: app }, { data: loc }, { data: stopRows }] =
    await Promise.all([
      getPolicySettings(db),
      db.from("profiles").select("first_name, last_name").eq("id", inst.trips.driver_id).maybeSingle(),
      db.from("driver_applications").select("make, model, colour, plate").eq("user_id", inst.trips.driver_id).maybeSingle(),
      db.from("instance_locations").select("lat, lng, recorded_at").eq("instance_id", b.trip_instance_id).maybeSingle(),
      db.rpc("trip_stops_xy", { p_trip: inst.trip_id }),
    ]);
  const stops = ((stopRows ?? []) as Array<{ stop_position: number; stop_name: string; lat: number; lng: number }>)
    .sort((a, c) => a.stop_position - c.stop_position)
    .map((s) => ({ name: s.stop_name, lat: s.lat, lng: s.lng }));
  const status: SharedTrip["status"] =
    rode || inst.status === "completed"
      ? "ended"
      : inst.status === "in_progress"
        ? "on_the_way"
        : "waiting";
  const freshness = locationFreshness(
    status === "on_the_way" && loc
      ? { lat: loc.lat, lng: loc.lng, recordedAt: new Date(loc.recorded_at) }
      : null,
    stops,
    now,
    policy.locationStaleSeconds,
  );
  return {
    driver: firstAndInitial(driver),
    car: app ? [app.colour, app.make, app.model].filter(Boolean).join(" ") : "",
    plate: app?.plate ?? "",
    route: stops.length ? `${stops[0]!.name} → ${stops[stops.length - 1]!.name}` : "",
    status,
    freshness,
    location: status === "on_the_way" && loc ? { lat: loc.lat, lng: loc.lng } : null,
  };
}
