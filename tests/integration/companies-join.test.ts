import { createHash, randomInt } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { FakeMailer } from "@/features/notify/fake-mailer";
import { getMembership } from "@/features/companies/queries";
import { joinWithCode, startEmailJoin, finishEmailJoin } from "@/features/companies/join";
import { acceptInvite, inviteStaff } from "@/features/companies/invites";
import { listStaff } from "@/features/companies/members";

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const mailer = new FakeMailer(db);
const T0 = new Date("2026-12-30T09:00:00Z");
const at = (minutes: number) => () => new Date(T0.getTime() + minutes * 60_000);
const deps = (minutes = 0) => ({ db, mailer, now: at(minutes) });
const RUN = randomInt(0, 1_000_000);
let seq = 0;
const users: string[] = [];
const companies: string[] = [];
const emails: string[] = [];

async function makeUser(opts: { admin?: boolean; verified?: boolean; first?: string } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  users.push(data.user.id);
  await db
    .from("profiles")
    .update({
      first_name: opts.first ?? "Ada", last_name: "Obi",
      verification_status: opts.verified === false ? "unverified" : "verified",
      is_admin: opts.admin ?? false,
    })
    .eq("id", data.user.id)
    .throwOnError();
  return data.user.id;
}

async function makeCompany(name = "Acme Ltd", domains = [`d${++seq}x${RUN}.ng`]): Promise<{ id: string; code: string; admin: string; domain: string }> {
  const platform = await makeUser({ admin: true });
  const { data, error } = await db.rpc("admin_create_company", {
    p_admin: platform, p_name: name, p_domains: domains, p_billing_mode: "invoice", p_fee: 0, p_now: T0.toISOString(),
  });
  if (error) throw new Error(error.message);
  const id = data as string;
  companies.push(id);
  const admin = await makeUser({ first: "Ada" });
  await db.rpc("admin_set_company_admin", { p_admin: platform, p_company: id, p_user: admin, p_now: T0.toISOString() }).throwOnError();
  const { data: c } = await db.from("companies").select("invite_code").eq("id", id).single();
  return { id, code: c!.invite_code!, admin, domain: domains[0] };
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
async function lastEmailTo(to: string) {
  emails.push(to);
  const { data } = await db.from("fake_outbox").select("body").eq("to_email", to).order("created_at", { ascending: false }).limit(1);
  return data?.[0]?.body ?? null;
}
async function member(user: string) {
  const { data } = await db.from("company_members").select("*").eq("user_id", user);
  return data ?? [];
}

afterAll(async () => {
  await db.from("company_invites").delete().in("company_id", companies);
  await db.from("company_email_codes").delete().in("user_id", users);
  await db.from("admin_audit_log").delete().in("admin_id", users);
  await db.from("company_members").delete().in("company_id", companies);
  await db.from("company_subsidy_rules").delete().in("company_id", companies);
  await db.from("companies").delete().in("id", companies);
  for (const e of emails) await db.from("fake_outbox").delete().eq("to_email", e);
  for (const id of users) await db.auth.admin.deleteUser(id);
});

describe("getMembership", () => {
  it("is the membership for an active member, null for a removed member and for a suspended company", async () => {
    const c = await makeCompany();
    const u = await makeUser();
    await joinWithCode(deps(), u, c.code);
    expect(await getMembership(db, u)).toEqual({ companyId: c.id, companyName: "Acme Ltd", role: "staff" });
    await db.from("companies").update({ status: "suspended" }).eq("id", c.id);
    expect(await getMembership(db, u)).toBeNull();
    await db.from("companies").update({ status: "active" }).eq("id", c.id);
    expect(await getMembership(db, u)).not.toBeNull();
    await db.rpc("remove_member", { p_admin: c.admin, p_user: u, p_now: T0.toISOString() }).throwOnError();
    expect(await getMembership(db, u)).toBeNull();
  });
});

describe("join with the invite code", () => {
  it("makes a verified user active staff via code (lower case and spaces tolerated)", async () => {
    const c = await makeCompany();
    const u = await makeUser();
    const r = await joinWithCode(deps(), u, ` ${c.code.toLowerCase()} `);
    expect(r).toEqual({ ok: true, companyName: "Acme Ltd" });
    const [m] = await member(u);
    expect(m).toMatchObject({ company_id: c.id, role: "staff", status: "active", joined_via: "code" });
  });

  it("refuses a disabled code and an unknown code with the same message", async () => {
    const c = await makeCompany();
    const u = await makeUser();
    await db.from("companies").update({ invite_code_enabled: false }).eq("id", c.id);
    expect(await joinWithCode(deps(), u, c.code)).toEqual({ ok: false, message: "That invite code isn't valid." });
    expect(await joinWithCode(deps(), u, "ZZZZZZZZ")).toEqual({ ok: false, message: "That invite code isn't valid." });
    expect(await member(u)).toHaveLength(0);
  });

  it("refuses an unverified user", async () => {
    const c = await makeCompany();
    const u = await makeUser({ verified: false });
    expect(await joinWithCode(deps(), u, c.code)).toEqual({ ok: false, message: "Finish verifying your identity first." });
  });

  it("refuses a user already in a company (A cannot join B)", async () => {
    const a = await makeCompany("Alpha");
    const b = await makeCompany("Beta", [`beta${RUN}.ng`]);
    const u = await makeUser();
    expect((await joinWithCode(deps(), u, a.code)).ok).toBe(true);
    expect(await joinWithCode(deps(), u, b.code)).toEqual({ ok: false, message: "You're already in a company." });
    expect(await joinWithCode(deps(), u, a.code)).toEqual({ ok: false, message: "You're already in a company." });
  });

  it("does not admit anyone to a suspended company", async () => {
    const c = await makeCompany();
    const u = await makeUser();
    await db.from("companies").update({ status: "suspended" }).eq("id", c.id);
    expect((await joinWithCode(deps(), u, c.code)).ok).toBe(false);
  });
});

describe("join with a work email", () => {
  it("sends a code to the lower-cased address and joins with the right code", async () => {
    const c = await makeCompany();
    const DOMAIN = c.domain;
    const u = await makeUser();
    const email = `ada@${DOMAIN}`;
    const r = await startEmailJoin(deps(), u, `ada@${DOMAIN.toUpperCase()}`);
    expect(r).toEqual({ ok: true });
    const body = await lastEmailTo(email);
    expect(body).toMatch(/^Your SeatShare company code\n\nYour code is \d{6}\. It expires in 15 minutes\.$/);
    const code = /\d{6}/.exec(body!)![0];
    // stored as a hash only
    const { data: rows } = await db.from("company_email_codes").select("code_hash").eq("user_id", u);
    expect(rows).toEqual([{ code_hash: sha(code) }]);
    expect(await finishEmailJoin(deps(5), u, code)).toEqual({ ok: true, companyName: "Acme Ltd" });
    const [m] = await member(u);
    expect(m).toMatchObject({ company_id: c.id, role: "staff", status: "active", joined_via: "email" });
    // a code works once
    expect((await finishEmailJoin(deps(6), u, code)).ok).toBe(false);
  });

  it("locks a code after 5 wrong tries, even for the right code", async () => {
    const { domain: DOMAIN } = await makeCompany();
    const u = await makeUser();
    await startEmailJoin(deps(), u, `bisi@${DOMAIN}`);
    const code = /\d{6}/.exec((await lastEmailTo(`bisi@${DOMAIN}`))!)![0];
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect(await finishEmailJoin(deps(1), u, wrong)).toEqual({ ok: false, message: "That code is wrong." });
    }
    expect(await finishEmailJoin(deps(2), u, code)).toEqual({ ok: false, message: "Too many wrong codes. Ask for a new one." });
    expect(await member(u)).toHaveLength(0);
    // a fresh code works
    await startEmailJoin(deps(3), u, `bisi@${DOMAIN}`);
    const { data } = await db.from("fake_outbox").select("body").eq("to_email", `bisi@${DOMAIN}`).order("created_at", { ascending: false }).limit(1);
    const fresh = /\d{6}/.exec(data![0].body)![0];
    expect((await finishEmailJoin(deps(4), u, fresh)).ok).toBe(true);
  });

  it("expires after 15 minutes", async () => {
    const { domain: DOMAIN } = await makeCompany();
    const u = await makeUser();
    await startEmailJoin(deps(), u, `chi@${DOMAIN}`);
    const code = /\d{6}/.exec((await lastEmailTo(`chi@${DOMAIN}`))!)![0];
    expect(await finishEmailJoin(deps(16), u, code)).toEqual({ ok: false, message: "That code has expired. Ask for a new one." });
  });

  it("says so for a domain with no company, and for a bad address", async () => {
    const u = await makeUser();
    expect(await startEmailJoin(deps(), u, "x@nowhere-company.example")).toEqual({
      ok: false, message: "We don't have a company for that email domain.",
    });
    expect((await startEmailJoin(deps(), u, "not-an-email")).ok).toBe(false);
  });

  it("refuses unverified users and users already in a company", async () => {
    const c = await makeCompany();
    const DOMAIN = c.domain;
    const unverified = await makeUser({ verified: false });
    expect(await startEmailJoin(deps(), unverified, `u@${DOMAIN}`)).toEqual({ ok: false, message: "Finish verifying your identity first." });
    const u = await makeUser();
    await joinWithCode(deps(), u, c.code);
    expect(await startEmailJoin(deps(), u, `u2@${DOMAIN}`)).toEqual({ ok: false, message: "You're already in a company." });
  });

  it("caps code requests: 5 per hour and 10 per 24 h", async () => {
    const { domain } = await makeCompany();
    const u = await makeUser();
    const to = `cap@${domain}`;
    const tooMany = { ok: false, message: "Too many codes requested. Try again later." };
    for (let i = 0; i < 5; i++) expect(await startEmailJoin(deps(i), u, to)).toEqual({ ok: true });
    expect(await startEmailJoin(deps(10), u, to)).toEqual(tooMany);
    // after the hour the oldest requests fall out of the window (requests at minutes 0..4 are older than an hour at minute 70)
    for (let i = 0; i < 5; i++) expect(await startEmailJoin(deps(70 + i), u, to)).toEqual({ ok: true });
    expect(await startEmailJoin(deps(80), u, to)).toEqual(tooMany);
    // 10 requests so far inside 24 h, so the 11th is refused even after the hour window clears
    expect(await startEmailJoin(deps(200), u, to)).toEqual(tooMany);
    // a day after the first request the window has room again
    expect(await startEmailJoin(deps(24 * 60 + 71), u, to)).toEqual({ ok: true });
    const { count } = await db.from("company_email_codes").select("id", { count: "exact", head: true }).eq("user_id", u);
    expect(count).toBe(11);
  });

  it("a code for one user cannot be used by another", async () => {
    const { domain: DOMAIN } = await makeCompany();
    const u = await makeUser();
    const other = await makeUser();
    await startEmailJoin(deps(), u, `dayo@${DOMAIN}`);
    const code = /\d{6}/.exec((await lastEmailTo(`dayo@${DOMAIN}`))!)![0];
    expect((await finishEmailJoin(deps(1), other, code)).ok).toBe(false);
    expect(await member(other)).toHaveLength(0);
  });
});

describe("invite links", () => {
  it("emails a link; accepting joins as 'invite'; a second accept and a late accept are invalid", async () => {
    const c = await makeCompany();
    const to = `bisi${RUN}@gmail.com`;
    expect(await inviteStaff(deps(), c.admin, [to, to.toUpperCase()])).toEqual({ ok: true, sent: 1 });
    const body = await lastEmailTo(to);
    expect(body).toMatch(/^Join Acme Ltd on SeatShare\n\nAda O\. invited you to Acme Ltd's ride group: .+\/join\/[A-Za-z0-9_-]{43}$/);
    const token = /\/join\/([A-Za-z0-9_-]{43})$/.exec(body!)![1];
    const { data: inv } = await db.from("company_invites").select("token_hash, email").eq("company_id", c.id);
    expect(inv).toEqual([{ token_hash: sha(token), email: to }]);

    const u = await makeUser();
    expect(await acceptInvite(deps(1), u, token)).toEqual({ ok: true, companyName: "Acme Ltd" });
    expect((await member(u))[0]).toMatchObject({ company_id: c.id, joined_via: "invite", status: "active" });
    const u2 = await makeUser();
    expect(await acceptInvite(deps(2), u2, token)).toEqual({ ok: false, message: "This invite link isn't valid any more." });

    await inviteStaff(deps(), c.admin, [`late${RUN}@gmail.com`]);
    const late = /\/join\/([A-Za-z0-9_-]{43})$/.exec((await lastEmailTo(`late${RUN}@gmail.com`))!)![1];
    expect(await acceptInvite(deps(15 * 24 * 60), u2, late)).toEqual({ ok: false, message: "This invite link isn't valid any more." });
    expect(await acceptInvite(deps(0), u2, "garbage")).toEqual({ ok: false, message: "This invite link isn't valid any more." });
  });

  it("keeps the invite when the user is unverified or already in a company", async () => {
    const c = await makeCompany();
    await inviteStaff(deps(), c.admin, [`keep${RUN}@gmail.com`]);
    const token = /\/join\/([A-Za-z0-9_-]{43})$/.exec((await lastEmailTo(`keep${RUN}@gmail.com`))!)![1];
    const unverified = await makeUser({ verified: false });
    expect(await acceptInvite(deps(1), unverified, token)).toEqual({ ok: false, message: "Finish verifying your identity first." });
    const other = await makeCompany("Other", [`other${RUN}.ng`]);
    const busy = await makeUser();
    await joinWithCode(deps(), busy, other.code);
    expect(await acceptInvite(deps(1), busy, token)).toEqual({ ok: false, message: "You're already in a company." });
    const fine = await makeUser();
    expect((await acceptInvite(deps(2), fine, token)).ok).toBe(true);
  });

  it("only company admins can invite; more than 50 or bad addresses are refused", async () => {
    const c = await makeCompany();
    const staff = await makeUser();
    await joinWithCode(deps(), staff, c.code);
    expect((await inviteStaff(deps(), staff, [`s${RUN}@gmail.com`])).ok).toBe(false);
    expect((await inviteStaff(deps(), c.admin, [])).ok).toBe(false);
    expect((await inviteStaff(deps(), c.admin, ["nope"])).ok).toBe(false);
    const many = Array.from({ length: 51 }, (_, i) => `m${i}-${RUN}@gmail.com`);
    expect((await inviteStaff(deps(), c.admin, many)).ok).toBe(false);
    const { count } = await db.from("company_invites").select("token_hash", { count: "exact", head: true }).eq("company_id", c.id);
    expect(count).toBe(0);
  });
});

describe("remove_member and leave_company", () => {
  const call = (admin: string, user: string) =>
    db.rpc("remove_member", { p_admin: admin, p_user: user, p_now: T0.toISOString() });

  it("refuses self and another admin, removes staff who can rejoin with a code", async () => {
    const c = await makeCompany();
    const staff = await makeUser();
    await joinWithCode(deps(), staff, c.code);
    const second = await makeUser();
    await db.from("company_members").insert({ company_id: c.id, user_id: second, role: "admin", joined_via: "admin" });

    expect((await call(c.admin, c.admin)).error?.message).toContain("SELF");
    expect((await call(c.admin, second)).error?.message).toContain("TARGET_ADMIN");
    expect((await call(staff, second)).error?.message).toContain("NOT_COMPANY_ADMIN");
    const outsider = await makeUser();
    expect((await call(c.admin, outsider)).error?.message).toContain("NOT_MEMBER");

    expect((await call(c.admin, staff)).error).toBeNull();
    const [m] = await member(staff);
    expect(m.status).toBe("removed");
    expect(new Date(m.removed_at!).getTime()).toBe(T0.getTime());
    expect(await getMembership(db, staff)).toBeNull();
    expect(await joinWithCode(deps(10), staff, c.code)).toEqual({ ok: true, companyName: "Acme Ltd" });
    expect((await member(staff))[0]).toMatchObject({ status: "active", removed_at: null });
  });

  it("an admin of another company cannot remove my staff", async () => {
    const a = await makeCompany("A1", [`a1${RUN}.ng`]);
    const b = await makeCompany("B1", [`b1${RUN}.ng`]);
    const staff = await makeUser();
    await joinWithCode(deps(), staff, a.code);
    expect((await call(b.admin, staff)).error?.message).toContain("NOT_MEMBER");
  });

  it("listStaff lists active and removed members", async () => {
    const c = await makeCompany();
    const staff = await makeUser({ first: "Bola" });
    await joinWithCode(deps(), staff, c.code);
    await call(c.admin, staff);
    const list = await listStaff(db, c.id);
    expect(list.map((s) => [s.name, s.role, s.status])).toEqual([
      ["Ada Obi", "admin", "active"], ["Bola Obi", "staff", "removed"],
    ]);
    expect(list[0].joinedAt).toBeInstanceOf(Date);
  });

  it("leave_company ends the member's own membership", async () => {
    const c = await makeCompany();
    const staff = await makeUser();
    await joinWithCode(deps(), staff, c.code);
    await db.rpc("leave_company", { p_user: staff, p_now: T0.toISOString() }).throwOnError();
    expect((await member(staff))[0].status).toBe("removed");
    expect((await db.rpc("leave_company", { p_user: staff, p_now: T0.toISOString() })).error?.message).toContain("NOT_MEMBER");
  });

  it("leave_company refuses company admins", async () => {
    const c = await makeCompany();
    const r = await db.rpc("leave_company", { p_user: c.admin, p_now: T0.toISOString() });
    expect(r.error?.message).toContain("IS_ADMIN");
    expect((await member(c.admin))[0].status).toBe("active");
  });
});

describe("account removal ends memberships", () => {
  it("set_user_status remove and anonymise_user mark the membership removed", async () => {
    const c = await makeCompany();
    const platform = await makeUser({ admin: true });
    const u1 = await makeUser();
    const u2 = await makeUser();
    await joinWithCode(deps(), u1, c.code);
    await joinWithCode(deps(), u2, c.code);
    await db.rpc("set_user_status", {
      p_admin: platform, p_user: u1, p_action: "remove", p_note: "test", p_now: T0.toISOString(),
    }).throwOnError();
    expect((await member(u1))[0]).toMatchObject({ status: "removed" });
    expect((await member(u1))[0].removed_at).not.toBeNull();
    expect(await getMembership(db, u1)).toBeNull();
    await db.rpc("anonymise_user", { p_user: u2, p_now: T0.toISOString() }).throwOnError();
    expect((await member(u2))[0].status).toBe("removed");
    // pausing does not
    const u3 = await makeUser();
    await joinWithCode(deps(), u3, c.code);
    await db.rpc("set_user_status", {
      p_admin: platform, p_user: u3, p_action: "pause", p_note: "test", p_now: T0.toISOString(),
    }).throwOnError();
    expect((await member(u3))[0].status).toBe("active");
  });
});
