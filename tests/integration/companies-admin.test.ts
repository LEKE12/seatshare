import { randomInt } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { FakeMailer } from "@/features/notify/fake-mailer";

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const NOW = "2026-12-30T09:00:00Z";
const users: string[] = [];
const companies: string[] = [];

async function makeUser(opts: { admin?: boolean; status?: "active" | "paused" } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  users.push(data.user.id);
  await db
    .from("profiles")
    .update({
      first_name: "Ada", last_name: "Obi", verification_status: "verified",
      is_admin: opts.admin ?? false, status: opts.status ?? "active",
    })
    .eq("id", data.user.id)
    .throwOnError();
  return data.user.id;
}

async function createCompany(admin: string, name = "Acme Ltd"): Promise<string> {
  const { data, error } = await db.rpc("admin_create_company", {
    p_admin: admin, p_name: name, p_domains: ["acme.ng"], p_billing_mode: "invoice", p_fee: 5_000_000, p_now: NOW,
  });
  if (error) throw new Error(error.message);
  companies.push(data as string);
  return data as string;
}

afterAll(async () => {
  await db.from("admin_audit_log").delete().in("admin_id", users);
  await db.from("company_members").delete().in("company_id", companies);
  await db.from("company_subsidy_rules").delete().in("company_id", companies);
  await db.from("companies").delete().in("id", companies);
  await db.from("fake_outbox").delete().eq("to_email", "ada@acme.ng");
  for (const id of users) await db.auth.admin.deleteUser(id);
});

describe("admin_create_company", () => {
  it("creates the company, invite code, none rule and audit row", async () => {
    const admin = await makeUser({ admin: true });
    const id = await createCompany(admin);
    const { data: c } = await db.from("companies").select("*").eq("id", id).single();
    expect(c?.name).toBe("Acme Ltd");
    expect(c?.email_domains).toEqual(["acme.ng"]);
    expect(c?.invite_code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{8}$/);
    expect(c?.billing_mode).toBe("invoice");
    expect(c?.monthly_fee_kobo).toBe(5_000_000);
    expect(c?.status).toBe("active");
    const { data: r } = await db.from("company_subsidy_rules").select("kind").eq("company_id", id).single();
    expect(r?.kind).toBe("none");
    const { data: log } = await db.from("admin_audit_log").select("action").eq("target_id", id).eq("admin_id", admin);
    expect(log).toHaveLength(1);
  });

  it("normalises domains to lower case without a leading @", async () => {
    const admin = await makeUser({ admin: true });
    const { data } = await db.rpc("admin_create_company", {
      p_admin: admin, p_name: "Dom", p_domains: ["@Acme.NG", " beta.com "], p_billing_mode: "prepaid", p_fee: 0, p_now: NOW,
    });
    companies.push(data as string);
    const { data: c } = await db.from("companies").select("email_domains").eq("id", data as string).single();
    expect([...(c?.email_domains ?? [])].sort()).toEqual(["acme.ng", "beta.com"]);
  });

  it("refuses non-admins and paused admins on every admin function", async () => {
    const admin = await makeUser({ admin: true });
    const company = await createCompany(admin);
    const target = await makeUser();
    for (const caller of [await makeUser(), await makeUser({ admin: true, status: "paused" })]) {
      const a = await db.rpc("admin_create_company", {
        p_admin: caller, p_name: "X", p_domains: [], p_billing_mode: "invoice", p_fee: 0, p_now: NOW,
      });
      expect(a.error?.message).toContain("NOT_ADMIN");
      const b = await db.rpc("admin_set_company_admin", { p_admin: caller, p_company: company, p_user: target, p_now: NOW });
      expect(b.error?.message).toContain("NOT_ADMIN");
      const c = await db.rpc("admin_set_subsidy_rule", { p_admin: caller, p_company: company, p_rule: { kind: "full" }, p_now: NOW });
      expect(c.error?.message).toContain("NOT_ADMIN");
    }
  });
});

describe("admin_set_company_admin", () => {
  it("makes a user company admin and refuses one active elsewhere", async () => {
    const admin = await makeUser({ admin: true });
    const a = await createCompany(admin);
    const b = await createCompany(admin, "Beta Ltd");
    const ada = await makeUser();
    const ok = await db.rpc("admin_set_company_admin", { p_admin: admin, p_company: a, p_user: ada, p_now: NOW });
    expect(ok.error).toBeNull();
    const { data: m } = await db.from("company_members").select("role, status, joined_via").eq("company_id", a).eq("user_id", ada).single();
    expect(m).toEqual({ role: "admin", status: "active", joined_via: "admin" });
    const other = await db.rpc("admin_set_company_admin", { p_admin: admin, p_company: b, p_user: ada, p_now: NOW });
    expect(other.error?.message).toContain("IN_OTHER_COMPANY");
  });

  it("promotes an existing staff member", async () => {
    const admin = await makeUser({ admin: true });
    const a = await createCompany(admin);
    const staff = await makeUser();
    await db.from("company_members").insert({ company_id: a, user_id: staff, role: "staff", joined_via: "code" }).throwOnError();
    await db.rpc("admin_set_company_admin", { p_admin: admin, p_company: a, p_user: staff, p_now: NOW }).throwOnError();
    const { data: m } = await db.from("company_members").select("role, joined_via").eq("company_id", a).eq("user_id", staff).single();
    expect(m).toEqual({ role: "admin", joined_via: "code" });
  });
});

describe("admin_set_subsidy_rule", () => {
  it("rejects percent 150 and stores a fixed rule", async () => {
    const admin = await makeUser({ admin: true });
    const id = await createCompany(admin);
    const bad = await db.rpc("admin_set_subsidy_rule", { p_admin: admin, p_company: id, p_rule: { kind: "percent", percent: 150 }, p_now: NOW });
    expect(bad.error).not.toBeNull();
    const ok = await db.rpc("admin_set_subsidy_rule", {
      p_admin: admin, p_company: id, p_rule: { kind: "fixed", amount_kobo: 30000, monthly_cap_kobo: 400000 }, p_now: NOW,
    });
    expect(ok.error).toBeNull();
    const { data: r } = await db.from("company_subsidy_rules").select("*").eq("company_id", id).single();
    expect(r).toMatchObject({ kind: "fixed", amount_kobo: 30000, monthly_cap_kobo: 400000, percent: null });
  });
});

describe("FakeMailer", () => {
  it("records one email row in fake_outbox", async () => {
    await new FakeMailer(db).send("ada@acme.ng", "Hello", "Your code is 123456");
    const { data } = await db.from("fake_outbox").select("channel, body").eq("to_email", "ada@acme.ng");
    expect(data).toEqual([{ channel: "email", body: "Hello\n\nYour code is 123456" }]);
  });
});
