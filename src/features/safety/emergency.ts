import type { SupabaseClient } from "@supabase/supabase-js";
import type { Notifier } from "@/features/notify/notifier";
import { notify } from "@/features/notify/notify";
import { env } from "@/lib/env";
import { getOrCreateToken, shareUrl } from "./share";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function firstAndInitial(p: { first_name: string | null; last_name: string | null } | null | undefined): string {
  const first = (p?.first_name ?? "").trim();
  const initial = (p?.last_name ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

/** Nearest stop name to the driver's last stored position, if any. */
async function lastKnownStop(db: SupabaseClient, instanceId: string): Promise<string | null> {
  const [{ data: loc }, { data: inst }] = await Promise.all([
    db.from("instance_locations").select("lat, lng").eq("instance_id", instanceId).maybeSingle(),
    db.from("trip_instances").select("trip_id").eq("id", instanceId).maybeSingle(),
  ]);
  if (!loc || !inst) return null;
  const { data: stops } = await db.rpc("trip_stops_xy", { p_trip: inst.trip_id });
  let best: string | null = null;
  let bd = Infinity;
  for (const s of (stops ?? []) as Array<{ stop_name: string; lat: number; lng: number }>) {
    const d = (s.lat - loc.lat) ** 2 + ((s.lng - loc.lng) * Math.cos((loc.lat * Math.PI) / 180)) ** 2;
    if (d < bd) { bd = d; best = s.stop_name; }
  }
  return best;
}

/**
 * At most 3 emergency SMS batches to the user's contacts per 60 minutes, so a stuck or repeated button press cannot
 * flood personal contacts or run up SMS costs. Staff SMS to admins is not limited. Records the batch when allowed. Fails open: if the check itself errors,
 * the SMS still go out.
 */
async function claimSmsBatch(db: SupabaseClient, userId: string, now: Date): Promise<boolean> {
  try {
    const { data, error } = await db.rpc("can_send_emergency_sms", { p_user: userId, p_now: now.toISOString() });
    if (error) throw new Error(error.message);
    if (data !== true) {
      console.error("emergency contact SMS limit reached; skipping contact SMS for user", userId);
      return false;
    }
    const { error: le } = await db.from("emergency_sms_log").insert({ user_id: userId, sent_at: now.toISOString() });
    if (le) console.error("emergency SMS log insert failed:", le.message);
  } catch (e) {
    console.error("emergency SMS limit check failed:", e);
  }
  return true;
}

/**
 * Any logged-in user can raise an emergency (no active-account requirement). Trip context is used only when the
 * user is that booking's passenger or that instance's driver. Every send is isolated: one failure never stops the rest.
 * Past the SMS limit only the contact SMS are skipped: the alert is recorded and admins still get push and SMS.
 */
export async function raiseEmergency(
  deps: { db: SupabaseClient; notifier: Notifier; appUrl?: string; now?: () => Date },
  userId: string,
  ctx: { bookingId?: string; instanceId?: string; lat?: number; lng?: number },
): Promise<{ ok: true; contactsAlerted: number }> {
  const { db, notifier } = deps;
  const appUrl = deps.appUrl ?? env.APP_URL;
  const now = (deps.now ?? (() => new Date()))();
  let bookingId: string | null = null;
  let instanceId: string | null = null;
  let asDriver = false;
  let linkable = false;
  try {
    if (ctx.bookingId && UUID.test(ctx.bookingId)) {
      const { data: b } = await db.from("bookings").select("id, passenger_id, status, trip_instance_id").eq("id", ctx.bookingId).maybeSingle();
      if (b && b.passenger_id === userId) { bookingId = b.id; instanceId = b.trip_instance_id; linkable = b.status === "confirmed" || b.status === "boarded"; }
    } else if (ctx.instanceId && UUID.test(ctx.instanceId)) {
      const { data: i } = await db.from("trip_instances").select("id, trips!inner(driver_id)").eq("id", ctx.instanceId).maybeSingle();
      if (i && (i.trips as unknown as { driver_id: string }).driver_id === userId) { instanceId = i.id; asDriver = true; }
    }
  } catch (e) {
    console.error("emergency context lookup failed:", e);
  }
  const lat = Number.isFinite(ctx.lat) && Math.abs(ctx.lat!) <= 90 ? ctx.lat! : null;
  const lng = Number.isFinite(ctx.lng) && Math.abs(ctx.lng!) <= 180 ? ctx.lng! : null;
  const { error } = await db
    .from("emergency_alerts")
    .insert({ user_id: userId, instance_id: instanceId, booking_id: bookingId, lat: lng === null ? null : lat, lng: lat === null ? null : lng, created_at: now.toISOString() });
  if (error) console.error("emergency alert insert failed:", error.message);

  const { data: me } = await db.from("profiles").select("first_name, last_name").eq("id", userId).maybeSingle();
  const who = firstAndInitial(me);

  let text = `SeatShare alert: ${who} pressed the emergency button.`;
  try {
    if (asDriver && instanceId) {
      const stop = await lastKnownStop(db, instanceId);
      text = `SeatShare alert: ${who} pressed the emergency button while driving.${stop ? ` Last known location near ${stop}.` : ""} If you can't reach them, call 112.`;
    } else if (bookingId && linkable) {
      const url = shareUrl(appUrl, await getOrCreateToken(db, bookingId));
      text = `SeatShare alert: ${who} pressed the emergency button during a ride. Live trip: ${url}. If you can't reach them, call 112.`;
    } else {
      text = `SeatShare alert: ${who} pressed the emergency button. If you can't reach them, call 112.`;
    }
  } catch (e) {
    console.error("emergency text build failed:", e);
    text = `SeatShare alert: ${who} pressed the emergency button during a ride. If you can't reach them, call 112.`;
  }

  // A user with no contacts sends no SMS, so the press does not count toward their SMS limit.
  const { data: contacts } = await db.from("emergency_contacts").select("phone").eq("user_id", userId);
  const contactSmsAllowed = (contacts ?? []).length > 0 && (await claimSmsBatch(db, userId, now));
  let contactsAlerted = 0;
  for (const c of contactSmsAllowed ? (contacts ?? []) : []) {
    try {
      if ((await notifier.sms(c.phone, text)) !== false) contactsAlerted += 1;
    } catch (e) {
      console.error("emergency contact sms failed:", e);
    }
  }

  try {
    const { data: admins } = await db.from("profiles").select("id").eq("is_admin", true).eq("status", "active");
    for (const a of admins ?? []) {
      try {
        await notify({ db, notifier }, a.id, {
          kind: "emergency",
          title: "Emergency alert",
          body: `${who} pressed the emergency button.`,
          url: "/admin/alerts",
        });
      } catch (e) {
        console.error("emergency admin notify failed:", e);
      }
      try {
        const { data: ap } = await db.from("profiles").select("phone").eq("id", a.id).maybeSingle();
        if (ap?.phone && !ap.phone.startsWith("removed-"))
          await notifier.sms(ap.phone, `Emergency alert: ${who} pressed the emergency button. /admin/alerts`);
      } catch (e) {
        console.error("emergency admin sms failed:", e);
      }
    }
  } catch (e) {
    console.error("emergency admin lookup failed:", e);
  }
  return { ok: true, contactsAlerted };
}
