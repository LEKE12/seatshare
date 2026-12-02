import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeNigerianPhone } from "@/lib/phone";

export const MAX_CONTACTS_MESSAGE = "You can save up to 3 contacts.";
export const BAD_CONTACT = "Enter a name and a valid Nigerian phone number.";
const GENERIC = "Something went wrong, please try again.";

export async function addEmergencyContact(
  deps: { db: SupabaseClient },
  userId: string,
  c: { name: string; phone: string },
): Promise<{ ok: true } | { ok: false; message: string }> {
  const name = String(c?.name ?? "").trim();
  const phone = normalizeNigerianPhone(String(c?.phone ?? ""));
  if (!name || name.length > 80 || !phone) return { ok: false, message: BAD_CONTACT };
  const { error } = await deps.db
    .from("emergency_contacts")
    .insert({ user_id: userId, name, phone });
  if (error) {
    // 23514 comes from the max-3 trigger.
    return { ok: false, message: error.code === "23514" || error.message.includes("MAX_CONTACTS") ? MAX_CONTACTS_MESSAGE : GENERIC };
  }
  return { ok: true };
}

export async function removeEmergencyContact(
  deps: { db: SupabaseClient },
  userId: string,
  id: string,
): Promise<void> {
  await deps.db.from("emergency_contacts").delete().eq("id", id).eq("user_id", userId);
}
