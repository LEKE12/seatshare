import { randomInt } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

vi.mock("server-only", () => ({}));
const { saveSettings } = await import("@/features/admin/settings-save");
const { SETTINGS_FIELDS } = await import("@/features/admin/settings-fields");

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const NOW = new Date("2027-01-02T09:00:00Z");
const users: string[] = [];

async function makeUser(admin: boolean): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  users.push(data.user.id);
  await db.from("profiles").update({ first_name: "Ada", last_name: "Obi", verification_status: "verified", is_admin: admin }).eq("id", data.user.id).throwOnError();
  return data.user.id;
}

async function form(table: "pricing" | "policy", over: Record<string, string> = {}): Promise<Record<string, string>> {
  const { data } = await db.from(table === "pricing" ? "pricing_settings" : "policy_settings").select("*").eq("id", 1).single();
  const row = data as unknown as Record<string, number>;
  const raw: Record<string, string> = {};
  for (const f of SETTINGS_FIELDS[table]) raw[f.key] = f.kind === "naira" ? String(Number(row[f.key]) / 100) : String(row[f.key]);
  return { ...raw, ...over };
}

let original: Record<string, unknown>;
let originalPolicy: Record<string, unknown>;
beforeAll(async () => {
  const { data } = await db.from("pricing_settings").select("*").eq("id", 1).single();
  original = data as Record<string, unknown>;
  const { data: pol } = await db.from("policy_settings").select("*").eq("id", 1).single();
  originalPolicy = pol as Record<string, unknown>;
});
afterAll(async () => {
  await db.from("pricing_settings").update(original as never).eq("id", 1).throwOnError();
  await db.from("policy_settings").update(originalPolicy as never).eq("id", 1).throwOnError();
  await db.from("admin_audit_log").delete().in("admin_id", users).throwOnError();
  for (const id of users) await db.auth.admin.deleteUser(id);
});

describe("admin settings", () => {
  it("saves a naira change as kobo and writes an audit row", async () => {
    const admin = await makeUser(true);
    const res = await saveSettings(db, admin, "pricing", await form("pricing", { booking_fee_kobo: "150" }), NOW);
    expect(res).toEqual({ ok: true });
    const { data } = await db.from("pricing_settings").select("booking_fee_kobo").eq("id", 1).single();
    expect(data?.booking_fee_kobo).toBe(15000);
    const { data: audit } = await db.from("admin_audit_log").select("action, details").eq("admin_id", admin);
    expect(audit).toHaveLength(1);
    expect(audit?.[0].action).toBe("settings_update");
    expect(JSON.stringify(audit?.[0].details)).toContain("15000");
  });

  it("refuses a non-admin and changes nothing", async () => {
    const user = await makeUser(false);
    const before = (await db.from("pricing_settings").select("booking_fee_kobo").eq("id", 1).single()).data?.booking_fee_kobo;
    const res = await saveSettings(db, user, "pricing", await form("pricing", { booking_fee_kobo: "999" }), NOW);
    expect(res.ok).toBe(false);
    const { data } = await db.from("pricing_settings").select("booking_fee_kobo").eq("id", 1).single();
    expect(data?.booking_fee_kobo).toBe(before);
  });

  it("rejects max band below min band with the exact message", async () => {
    const admin = await makeUser(true);
    const res = await saveSettings(db, admin, "pricing", await form("pricing", { band_min_pct: "90", band_max_pct: "80" }), NOW);
    expect(res).toEqual({ ok: false, error: "Check the values: Max band must be at least Min band." });
    const { data } = await db.from("pricing_settings").select("band_min_pct, band_max_pct").eq("id", 1).single();
    expect(data).toEqual({ band_min_pct: original.band_min_pct, band_max_pct: original.band_max_pct });
  });

  it("rejects bad numbers in validation", async () => {
    const admin = await makeUser(true);
    for (const bad of ["-5", "1.5", "abc", ""]) {
      const res = await saveSettings(db, admin, "policy", await form("policy", { strikes_to_pause: bad }), NOW);
      expect(res.ok).toBe(false);
    }
    const res = await saveSettings(db, admin, "pricing", await form("pricing", { booking_fee_kobo: "1.234" }), NOW);
    expect(res.ok).toBe(false);
  });

  it("the database refuses an unknown key and leaves values alone", async () => {
    const admin = await makeUser(true);
    const before = (await db.from("pricing_settings").select("booking_fee_kobo").eq("id", 1).single()).data?.booking_fee_kobo;
    const { error } = await db.rpc("admin_update_settings", {
      p_admin: admin, p_table: "pricing", p_values: { booking_fee_kobo: 1, id: 2 }, p_now: NOW.toISOString(),
    });
    expect(error?.message).toContain("UNKNOWN_SETTING");
    const { data } = await db.from("pricing_settings").select("booking_fee_kobo").eq("id", 1).single();
    expect(data?.booking_fee_kobo).toBe(before);
  });

  it("the database check constraint is the final guard", async () => {
    const admin = await makeUser(true);
    const res = await saveSettings(db, admin, "policy", await form("policy", { passenger_half_refund_pct: "100" }), NOW);
    expect(res.ok).toBe(true);
    const { error } = await db.rpc("admin_update_settings", {
      p_admin: admin, p_table: "policy", p_values: { passenger_half_refund_pct: 101 }, p_now: NOW.toISOString(),
    });
    expect(error?.message).toMatch(/check constraint/);
  });
});
