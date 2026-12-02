import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { displayName } from "@/features/chat/chat";

export const WRONG_CODE = "That code doesn't match a passenger on this trip.";
export const LOCKED_CODE = "Too many wrong codes. Try again in 10 minutes.";

export async function boardPassenger(
  deps: { db: SupabaseClient; now?: () => Date },
  driverId: string,
  instanceId: string,
  code: string,
): Promise<
  | { ok: true; passenger: string; bookingId: string }
  | { ok: false; message: string }
> {
  const { db } = deps;
  const now = (deps.now ?? (() => new Date()))();
  const generic = {
    ok: false as const,
    message: "Something went wrong, please try again.",
  };
  const clean = String(code ?? "").trim();
  if (!/^[0-9a-f-]{36}$/i.test(String(instanceId))) return generic;
  if (!/^\d{4}$/.test(clean)) return { ok: false, message: WRONG_CODE };
  const { data, error } = await db.rpc("board_with_code", {
    p_instance: instanceId,
    p_driver: driverId,
    p_code: clean,
    p_now: now.toISOString(),
  });
  if (error) return generic;
  const r = data as { ok: boolean; booking_id?: string; error?: string };
  if (!r.ok) {
    if (r.error === "LOCKED") return { ok: false, message: LOCKED_CODE };
    if (r.error === "NOT_STARTED")
      return {
        ok: false,
        message: "Start the trip before boarding passengers.",
      };
    return { ok: false, message: WRONG_CODE };
  }
  const { data: b } = await db
    .from("bookings")
    .select("passenger_id")
    .eq("id", r.booking_id!)
    .single();
  const { data: p } = await db
    .from("profiles")
    .select("first_name, last_name")
    .eq("id", b!.passenger_id)
    .maybeSingle();
  return {
    ok: true,
    passenger: displayName(p ?? undefined),
    bookingId: r.booking_id!,
  };
}
