import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  openConversation,
  openDriverConversation,
  sendMessage,
} from "@/features/chat/chat";

export { QUICK_MESSAGES, isQuickMessage } from "./quick-texts";
import { isQuickMessage } from "./quick-texts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sends one of the fixed texts in the booking's conversation (opened on demand). Masking and the chat window apply. */
export async function sendQuickMessage(
  deps: { db: SupabaseClient; now?: () => Date },
  userId: string,
  bookingId: string,
  text: string,
): Promise<{ ok: boolean }> {
  if (!UUID.test(String(bookingId))) return { ok: false };
  const { db } = deps;
  const { data: b } = await db
    .from("bookings")
    .select(
      "id, passenger_id, trip_instances!inner(trip_id, trips!inner(driver_id))",
    )
    .eq("id", bookingId)
    .maybeSingle();
  if (!b) return { ok: false };
  const inst = b.trip_instances as unknown as {
    trip_id: string;
    trips: { driver_id: string };
  };
  const role =
    inst.trips.driver_id === userId
      ? "driver"
      : b.passenger_id === userId
        ? "passenger"
        : null;
  if (!role || !isQuickMessage(role, text)) return { ok: false };
  const conv =
    role === "driver"
      ? await openDriverConversation(db, userId, bookingId)
      : await openConversation(db, userId, inst.trip_id);
  if (!conv.ok) return { ok: false };
  const sent = await sendMessage(deps, userId, conv.conversationId, text);
  return { ok: sent.ok };
}
