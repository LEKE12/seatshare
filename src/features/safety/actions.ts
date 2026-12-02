"use server";

import { redirect } from "next/navigation";
import { requireActive, requireAdmin, requireUser } from "@/lib/auth/guards";
import { createAdminSupabase } from "@/lib/supabase/admin";
import { getNotifier } from "@/features/notify/get-notifier";
import { env } from "@/lib/env";
import { createShareLink, readShareLink, type SharedTrip } from "./share";
import { addEmergencyContact, removeEmergencyContact, MAX_CONTACTS_MESSAGE } from "./contacts";
import { raiseEmergency } from "./emergency";
import { resolveAlert } from "./admin";

export async function createShareLinkAction(
  bookingId: string,
): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const { userId } = await requireActive();
  return createShareLink({ db: createAdminSupabase(), appUrl: env.APP_URL }, userId, bookingId);
}

/** Logged-in users only: a paused user must still be able to raise an emergency. */
export async function raiseEmergencyAction(ctx: {
  bookingId?: string;
  instanceId?: string;
  lat?: number;
  lng?: number;
}): Promise<{ ok: true; contactsAlerted: number }> {
  const { userId } = await requireUser();
  const db = createAdminSupabase();
  return raiseEmergency({ db, notifier: getNotifier(db), appUrl: env.APP_URL }, userId, {
    bookingId: typeof ctx?.bookingId === "string" ? ctx.bookingId : undefined,
    instanceId: typeof ctx?.instanceId === "string" ? ctx.instanceId : undefined,
    lat: typeof ctx?.lat === "number" ? ctx.lat : undefined,
    lng: typeof ctx?.lng === "number" ? ctx.lng : undefined,
  });
}

export async function addContactAction(formData: FormData): Promise<void> {
  const { userId } = await requireActive();
  const r = await addEmergencyContact({ db: createAdminSupabase() }, userId, {
    name: String(formData.get("name") ?? ""),
    phone: String(formData.get("phone") ?? ""),
  });
  if (!r.ok) redirect(`/profile/emergency-contacts?e=${r.message === MAX_CONTACTS_MESSAGE ? "max" : "bad"}`);
  redirect("/profile/emergency-contacts?saved=1");
}

export async function removeContactAction(formData: FormData): Promise<void> {
  const { userId } = await requireUser();
  await removeEmergencyContact({ db: createAdminSupabase() }, userId, String(formData.get("id") ?? ""));
  redirect("/profile/emergency-contacts");
}

export async function resolveAlertAction(formData: FormData): Promise<void> {
  const { userId } = await requireAdmin();
  const r = await resolveAlert(
    { db: createAdminSupabase() },
    userId,
    String(formData.get("id") ?? ""),
    String(formData.get("note") ?? ""),
  );
  redirect(r.ok ? "/admin/alerts?resolved=1" : "/admin/alerts?e=1");
}

/** Anonymous polling for the share page: possession of the token is the authorisation. */
export async function readShareAction(token: string): Promise<SharedTrip | null> {
  return readShareLink(createAdminSupabase(), String(token), new Date());
}
