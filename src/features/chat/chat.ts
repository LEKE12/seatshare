import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { maskMessage } from "./mask";

const DAY_MS = 24 * 3_600_000;
export const CHAT_CLOSED = "This chat has closed.";
const NOT_AVAILABLE = "This chat isn't available.";

function displayName(
  p: { first_name: string | null; last_name: string | null } | undefined,
): string {
  const first = (p?.first_name ?? "").trim();
  const initial = (p?.last_name ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function openConversation(
  db: SupabaseClient,
  userId: string,
  tripId: string,
): Promise<
  { ok: true; conversationId: string } | { ok: false; message: string }
> {
  const unavailable = {
    ok: false as const,
    message: "This ride isn't available.",
  };
  if (!UUID.test(String(tripId))) return unavailable;
  const { data: me } = await db
    .from("profiles")
    .select("verification_status")
    .eq("id", userId)
    .maybeSingle();
  if (me?.verification_status !== "verified")
    return { ok: false, message: "Verify your identity to chat." };

  const { data: trip } = await db
    .from("trips")
    .select("id, driver_id")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip) return unavailable;
  if (trip.driver_id === userId)
    return { ok: false, message: "You can't message yourself." };

  const { data: existing } = await db
    .from("conversations")
    .select("id")
    .eq("trip_id", tripId)
    .eq("passenger_id", userId)
    .maybeSingle();
  if (existing) return { ok: true, conversationId: existing.id };

  const { data: visible } = await db.rpc("can_view_trip", {
    p_user: userId,
    p_trip: tripId,
  });
  if (!visible) {
    // A passenger with a confirmed booking can always reach the driver, even if the trip was stopped.
    const { data: booked } = await db
      .from("bookings")
      .select("id, trip_instances!inner(trip_id)")
      .eq("passenger_id", userId)
      .eq("status", "confirmed")
      .eq("trip_instances.trip_id", tripId)
      .limit(1);
    if (!booked || booked.length === 0) return unavailable;
  }

  const { data: created, error } = await db
    .from("conversations")
    .insert({
      trip_id: tripId,
      passenger_id: userId,
      driver_id: trip.driver_id,
    })
    .select("id")
    .single();
  if (error?.code === "23505") {
    const { data: again } = await db
      .from("conversations")
      .select("id")
      .eq("trip_id", tripId)
      .eq("passenger_id", userId)
      .single();
    if (again) return { ok: true, conversationId: again.id };
  }
  if (error || !created)
    return { ok: false, message: "Something went wrong, please try again." };
  return { ok: true, conversationId: created.id };
}

export async function sendMessage(
  deps: { db: SupabaseClient; now?: () => Date },
  userId: string,
  conversationId: string,
  text: string,
): Promise<{ ok: true; flagged: boolean } | { ok: false; message: string }> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const notAvailable = { ok: false as const, message: NOT_AVAILABLE };
  if (!UUID.test(String(conversationId))) return notAvailable;
  const { data: conv } = await db
    .from("conversations")
    .select("id, trip_id, passenger_id, driver_id")
    .eq("id", conversationId)
    .maybeSingle();
  if (!conv || (conv.passenger_id !== userId && conv.driver_id !== userId))
    return notAvailable;

  const trimmed = String(text ?? "").trim();
  if (trimmed.length === 0) return { ok: false, message: "Type a message." };
  if (trimmed.length > 1000)
    return { ok: false, message: "Messages can be up to 1000 characters." };

  const { data: trip } = await db
    .from("trips")
    .select("status")
    .eq("id", conv.trip_id)
    .single();
  if (trip?.status !== "active") {
    const since = new Date(now.getTime() - DAY_MS).toISOString();
    const { data: booked } = await db
      .from("bookings")
      .select("id, trip_instances!inner(trip_id, departure_at)")
      .eq("passenger_id", conv.passenger_id)
      .eq("status", "confirmed")
      .eq("trip_instances.trip_id", conv.trip_id)
      .gt("trip_instances.departure_at", since)
      .limit(1);
    if (!booked || booked.length === 0)
      return { ok: false, message: CHAT_CLOSED };
  }

  const masked = maskMessage(trimmed);
  const { error } = await db.from("messages").insert({
    conversation_id: conversationId,
    sender_id: userId,
    body: masked.body,
    flagged: masked.flagged,
    flag_reasons: masked.reasons,
    created_at: now.toISOString(),
  });
  if (error)
    return { ok: false, message: "Something went wrong, please try again." };
  await db
    .from("conversations")
    .update({ last_message_at: now.toISOString() })
    .eq("id", conversationId);
  return { ok: true, flagged: masked.flagged };
}

export type ConversationSummary = {
  id: string;
  tripId: string;
  otherName: string;
  route: string;
  lastMessage: string | null;
  lastMessageAt: Date | null;
};

export async function listConversations(
  db: SupabaseClient,
  userId: string,
): Promise<ConversationSummary[]> {
  const { data } = await db
    .from("conversations")
    .select("id, trip_id, passenger_id, driver_id, created_at, last_message_at")
    .or(`passenger_id.eq.${userId},driver_id.eq.${userId}`);
  const convs = data ?? [];
  if (convs.length === 0) return [];
  const otherIds = [
    ...new Set(
      convs.map((c) =>
        c.passenger_id === userId ? c.driver_id : c.passenger_id,
      ),
    ),
  ];
  const tripIds = [...new Set(convs.map((c) => c.trip_id))];
  const [{ data: profiles }, { data: stops }, { data: msgs }] =
    await Promise.all([
      db
        .from("profiles")
        .select("id, first_name, last_name")
        .in("id", otherIds),
      db
        .from("trip_stops")
        .select("trip_id, position, name")
        .in("trip_id", tripIds)
        .order("position"),
      db
        .from("messages")
        .select("conversation_id, body, created_at")
        .in(
          "conversation_id",
          convs.map((c) => c.id),
        )
        .order("created_at", { ascending: false }),
    ]);
  return convs
    .map((c) => {
      const otherId = c.passenger_id === userId ? c.driver_id : c.passenger_id;
      const s = (stops ?? []).filter((x) => x.trip_id === c.trip_id);
      const last = (msgs ?? []).find((m) => m.conversation_id === c.id);
      return {
        id: c.id,
        tripId: c.trip_id,
        otherName: displayName((profiles ?? []).find((p) => p.id === otherId)),
        route: s.length ? `${s[0].name} → ${s[s.length - 1].name}` : "",
        lastMessage: last?.body ?? null,
        lastMessageAt: new Date(c.last_message_at ?? c.created_at),
      };
    })
    .sort((a, b) => b.lastMessageAt!.getTime() - a.lastMessageAt!.getTime());
}

/** Senders with at least 3 flagged messages in the 7 days before `now`. */
export async function listFlaggedSenders(
  db: SupabaseClient,
  now: Date = new Date(),
): Promise<
  Array<{ userId: string; name: string; count: number; lastAt: Date }>
> {
  const { data } = await db
    .from("messages")
    .select("sender_id, created_at")
    .eq("flagged", true)
    .gte("created_at", new Date(now.getTime() - 7 * DAY_MS).toISOString())
    .lte("created_at", now.toISOString());
  const by = new Map<string, { count: number; lastAt: Date }>();
  for (const m of data ?? []) {
    const at = new Date(m.created_at);
    const cur = by.get(m.sender_id) ?? { count: 0, lastAt: at };
    by.set(m.sender_id, {
      count: cur.count + 1,
      lastAt: at > cur.lastAt ? at : cur.lastAt,
    });
  }
  const ids = [...by.entries()].filter(([, v]) => v.count >= 3).map(([k]) => k);
  if (ids.length === 0) return [];
  const { data: profiles } = await db
    .from("profiles")
    .select("id, first_name, last_name")
    .in("id", ids);
  return ids
    .map((id) => ({
      userId: id,
      name: displayName((profiles ?? []).find((p) => p.id === id)),
      ...by.get(id)!,
    }))
    .sort((a, b) => b.count - a.count);
}
