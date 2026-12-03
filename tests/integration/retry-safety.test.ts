import { randomInt, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { FakeNotifier } from "@/features/notify/fake-notifier";
import { FakePaymentProvider } from "@/features/booking/payments/fake-provider";
import type { PaymentProvider } from "@/features/booking/payments/provider";
import { runJobs } from "@/features/jobs/run";
import { refundsJob } from "@/features/jobs/refunds";
import { payoutsJob } from "@/features/jobs/payouts";
import { listNeedsAttention } from "@/features/settlement/needs-attention";
import { raiseEmergency } from "@/features/safety/emergency";
import { deleteUserAndData } from "../../scripts/delete-user-core";

const db = createClient<Database>(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const created: string[] = [];
const fake = new FakePaymentProvider(db);
// Far from every other test file's clock, so their jobs and ours never meet on time windows.
const NOW = new Date("2027-03-01T09:00:00Z");
const MIN = 60_000;
const at = (d: Date, minutes: number) => new Date(d.getTime() + minutes * MIN);

afterEach(async () => {
  await db.from("driver_applications").update({ bank_verified_at: null }).in("user_id", created);
  for (const id of created.splice(0)) await deleteUserAndData(db, id, new FakeNotifier(db));
});

async function makeUser(opts: { driver?: boolean; first?: string; last?: string } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  const { data, error } = await db.auth.admin.createUser({ phone, phone_confirm: true });
  if (error || !data.user) throw error ?? new Error("no user");
  created.push(data.user.id);
  const { error: e } = await db
    .from("profiles")
    .update({
      first_name: opts.first ?? (opts.driver ? "Bisi" : "Ada"),
      last_name: opts.last ?? (opts.driver ? "Lawal" : "Okafor"),
      date_of_birth: "1990-01-01",
      gender: "female",
      verification_status: "verified",
    })
    .eq("id", data.user.id);
  if (e) throw e;
  if (opts.driver) {
    const { error: e2 } = await db.from("driver_applications").insert({
      user_id: data.user.id,
      status: "approved",
      plate: `T${randomInt(100000, 999999)}XY`,
      make: "Toyota",
      model: "Corolla",
      colour: "silver",
      seats: 4,
      bank_code: "058",
      bank_account_number: `01${randomInt(10000000, 99999999)}`,
      bank_account_name: "Bisi Lawal",
      bank_verified_at: NOW.toISOString(),
    });
    if (e2) throw e2;
  }
  return data.user.id;
}

/** A paid payment owed `kobo` back (refund_payable, balanced against paystack_cash). */
async function owedPayment(passenger: string, kobo: number) {
  const reference = `rs_${randomUUID()}`;
  const { data: p, error } = await db
    .from("payments")
    .insert({ reference, passenger_id: passenger, amount_kobo: kobo, provider: "fake", status: "success" })
    .select("id")
    .single();
  if (error) throw error;
  const txn = randomUUID();
  const { error: le } = await db.from("ledger_entries").insert([
    { txn_id: txn, account: "paystack_cash", payment_id: p.id, debit_kobo: kobo, credit_kobo: 0 },
    { txn_id: txn, account: "refund_payable", payment_id: p.id, credit_kobo: kobo, debit_kobo: 0 },
  ]);
  if (le) throw le;
  return { paymentId: p.id as string, reference };
}

/** Claims a refund (start_refund) and "crashes" before the provider call: the row is left pending. */
async function stuckRefund(passenger: string, kobo: number, claimAt: Date) {
  const pay = await owedPayment(passenger, kobo);
  const refundRef = `rf_${randomUUID()}`;
  const { data, error } = await db.rpc("start_refund", {
    p_payment: pay.paymentId,
    p_refund_ref: refundRef,
    p_now: claimAt.toISOString(),
  });
  if (error) throw error;
  expect(Number(data)).toBe(kobo);
  return { ...pay, refundRef };
}

/** Credits a driver's available balance, then claims a payout (start_payout) left pending. */
async function stuckPayout(driver: string, kobo: number, claimAt: Date) {
  const txn = randomUUID();
  const { error } = await db.from("ledger_entries").insert([
    { txn_id: txn, account: "driver_available", driver_id: driver, credit_kobo: kobo, debit_kobo: 0 },
    { txn_id: txn, account: "platform_fees", debit_kobo: kobo, credit_kobo: 0 },
  ]);
  if (error) throw error;
  const transferRef = `tr_${randomUUID()}`;
  const { data: id, error: e } = await db.rpc("start_payout", {
    p_driver: driver,
    p_amount: kobo,
    p_ref: transferRef,
    p_now: claimAt.toISOString(),
  });
  if (e) throw e;
  return { payoutId: id as string, transferRef };
}

type Calls = {
  refund: string[];
  transfer: string[];
  lookupRefund: Array<Parameters<PaymentProvider["lookupRefund"]>[0]>;
  lookupTransfer: string[];
};
/** The fake provider with call recording and optional overrides. */
function spy(over: Partial<Pick<PaymentProvider, "refund" | "transfer" | "lookupRefund" | "lookupTransfer">> = {}) {
  const calls: Calls = { refund: [], transfer: [], lookupRefund: [], lookupTransfer: [] };
  const payments: PaymentProvider = {
    name: "fake",
    initializeCharge: (i) => fake.initializeCharge(i),
    verifyCharge: (r) => fake.verifyCharge(r),
    refund: async (i) => {
      calls.refund.push(i.refundRef);
      return (over.refund ?? fake.refund.bind(fake))(i);
    },
    transfer: async (i) => {
      calls.transfer.push(i.transferRef);
      return (over.transfer ?? fake.transfer.bind(fake))(i);
    },
    lookupRefund: async (i) => {
      calls.lookupRefund.push(i);
      return (over.lookupRefund ?? fake.lookupRefund.bind(fake))(i);
    },
    lookupTransfer: async (r) => {
      calls.lookupTransfer.push(r);
      return (over.lookupTransfer ?? fake.lookupTransfer.bind(fake))(r);
    },
  };
  return { calls, deps: { db, notifier: new FakeNotifier(db), payments } };
}

async function refundRow(refundRef: string) {
  const { data, error } = await db
    .from("refunds")
    .select("status, attempts, provider_ref")
    .eq("refund_ref", refundRef)
    .single();
  if (error) throw error;
  return data;
}
async function payoutRow(id: string) {
  const { data, error } = await db.from("payouts").select("status, attempts, failure_reason").eq("id", id).single();
  if (error) throw error;
  return data;
}
async function owed(paymentId: string) {
  const { data } = await db
    .from("ledger_entries")
    .select("credit_kobo, debit_kobo")
    .eq("payment_id", paymentId)
    .eq("account", "refund_payable");
  return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo), 0);
}
async function inTransit(driver: string) {
  const { data } = await db
    .from("ledger_entries")
    .select("credit_kobo, debit_kobo")
    .eq("driver_id", driver)
    .eq("account", "transfers_in_transit");
  return (data ?? []).reduce((a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo), 0);
}

describe("refund re-drive asks the provider first", () => {
  it("never looks up on the first send", async () => {
    const p = await makeUser();
    const pay = await owedPayment(p, 50000);
    const s = spy();
    await runJobs(s.deps, NOW, [refundsJob]);
    expect(s.calls.lookupRefund.filter((l) => l.reference === pay.reference)).toEqual([]);
    expect(await owed(pay.paymentId)).toBe(0);
  });

  it("provider already succeeded: finalised as success with no refund() call", async () => {
    const p = await makeUser();
    const t0 = at(NOW, 10);
    const r = await stuckRefund(p, 50000, t0);
    const s = spy({ lookupRefund: async () => ({ status: "success", providerRef: "prov_123" }) });
    await runJobs(s.deps, at(t0, 11), [refundsJob]);
    expect(s.calls.lookupRefund).toContainEqual({
      reference: r.reference,
      refundRef: r.refundRef,
      amountKobo: 50000,
      claimedAt: t0,
    });
    expect(s.calls.refund).not.toContain(r.refundRef);
    expect(await refundRow(r.refundRef)).toMatchObject({ status: "succeeded", provider_ref: "prov_123" });
    expect(await owed(r.paymentId)).toBe(0);
  });

  it("provider has no record: re-sends with the same refundRef", async () => {
    const p = await makeUser();
    const t0 = at(NOW, 20);
    const r = await stuckRefund(p, 40000, t0);
    const s = spy(); // the fake has no fake_refunds row for this ref, so lookup says not_found
    await runJobs(s.deps, at(t0, 11), [refundsJob]);
    expect(s.calls.lookupRefund.map((l) => l.refundRef)).toContain(r.refundRef);
    expect(s.calls.refund.filter((x) => x === r.refundRef)).toHaveLength(1);
    expect(await refundRow(r.refundRef)).toMatchObject({ status: "succeeded" });
    expect(await owed(r.paymentId)).toBe(0);
  });

  it("provider still pending: stays pending, no refund() call, no attempt used", async () => {
    const p = await makeUser();
    const t0 = at(NOW, 30);
    const r = await stuckRefund(p, 30000, t0);
    const s = spy({ lookupRefund: async () => ({ status: "pending" }) });
    for (const m of [11, 22, 33, 44, 55, 66]) await runJobs(s.deps, at(t0, m), [refundsJob]);
    expect(s.calls.lookupRefund.filter((l) => l.refundRef === r.refundRef)).toHaveLength(6);
    expect(s.calls.refund).not.toContain(r.refundRef);
    expect(await refundRow(r.refundRef)).toMatchObject({ status: "pending", attempts: 0 });
    expect(await owed(r.paymentId)).toBe(30000);
  });
});

describe("payout re-drive asks the provider first", () => {
  it("never looks up on the first send", async () => {
    const d = await makeUser({ driver: true });
    const txn = randomUUID();
    await db.from("ledger_entries").insert([
      { txn_id: txn, account: "driver_available", driver_id: d, credit_kobo: 200000, debit_kobo: 0 },
      { txn_id: txn, account: "platform_fees", debit_kobo: 200000, credit_kobo: 0 },
    ]);
    const s = spy();
    await runJobs(s.deps, NOW, [payoutsJob]);
    const { data } = await db.from("payouts").select("status, transfer_ref").eq("driver_id", d);
    expect(data).toEqual([expect.objectContaining({ status: "paid" })]);
    expect(s.calls.lookupTransfer).not.toContain(data![0].transfer_ref);
  });

  it("provider already succeeded: settled as paid with no transfer() call", async () => {
    const d = await makeUser({ driver: true });
    const t0 = at(NOW, 40);
    const p = await stuckPayout(d, 150000, t0);
    const s = spy({ lookupTransfer: async () => ({ status: "success", providerRef: "prov_tr" }) });
    await runJobs(s.deps, at(t0, 11), [payoutsJob]);
    expect(s.calls.lookupTransfer).toContain(p.transferRef);
    expect(s.calls.transfer).not.toContain(p.transferRef);
    expect(await payoutRow(p.payoutId)).toMatchObject({ status: "paid" });
    expect(await inTransit(d)).toBe(0);
  });

  it("provider has no record: re-sends with the same transferRef", async () => {
    const d = await makeUser({ driver: true });
    const t0 = at(NOW, 50);
    const p = await stuckPayout(d, 150000, t0);
    const s = spy();
    await runJobs(s.deps, at(t0, 11), [payoutsJob]);
    expect(s.calls.lookupTransfer).toContain(p.transferRef);
    expect(s.calls.transfer.filter((x) => x === p.transferRef)).toHaveLength(1);
    expect(await payoutRow(p.payoutId)).toMatchObject({ status: "paid" });
  });

  it("provider still pending: stays pending, no transfer() call, no attempt used", async () => {
    const d = await makeUser({ driver: true });
    const t0 = at(NOW, 60);
    const p = await stuckPayout(d, 150000, t0);
    const s = spy({ lookupTransfer: async () => ({ status: "pending" }) });
    for (const m of [11, 22, 33, 44, 55, 66]) await runJobs(s.deps, at(t0, m), [payoutsJob]);
    expect(s.calls.lookupTransfer.filter((x) => x === p.transferRef)).toHaveLength(6);
    expect(s.calls.transfer).not.toContain(p.transferRef);
    expect(await payoutRow(p.payoutId)).toMatchObject({ status: "pending", attempts: 0 });
    expect(await inTransit(d)).toBe(150000);
  });

  it("provider says failed: settled as failed with its reason and the money returns", async () => {
    const d = await makeUser({ driver: true });
    const t0 = at(NOW, 70);
    const p = await stuckPayout(d, 150000, t0);
    const s = spy({ lookupTransfer: async () => ({ status: "failed", reason: "Account closed" }) });
    await runJobs(s.deps, at(t0, 11), [payoutsJob]);
    expect(s.calls.transfer).not.toContain(p.transferRef);
    expect(await payoutRow(p.payoutId)).toMatchObject({ status: "failed", failure_reason: "Account closed" });
    expect(await inTransit(d)).toBe(0);
  });
});

describe("retry cap", () => {
  const down = async (): Promise<never> => {
    throw new Error("provider unreachable");
  };

  it("the 5th failed refund re-drive marks it failed_final; staff see it under Needs attention", async () => {
    const p = await makeUser({ first: "Chioma", last: "Eze" });
    const t0 = at(NOW, 200);
    const r = await stuckRefund(p, 70000, t0);
    const s = spy({ refund: down });
    for (let k = 1; k <= 4; k++) {
      await runJobs(s.deps, at(t0, 11 * k), [refundsJob]);
      expect(await refundRow(r.refundRef)).toMatchObject({ status: "pending", attempts: k });
    }
    await runJobs(s.deps, at(t0, 55), [refundsJob]);
    expect(await refundRow(r.refundRef)).toMatchObject({ status: "failed_final", attempts: 5 });
    // no longer re-driven, and no fresh refund is started for the payment
    const before = s.calls.lookupRefund.length;
    await runJobs(s.deps, at(t0, 200), [refundsJob]);
    expect(s.calls.lookupRefund.filter((l) => l.refundRef === r.refundRef)).toHaveLength(5);
    expect(s.calls.lookupRefund.length - before).toBe(0);
    const { data: rows } = await db.from("refunds").select("status").eq("payment_id", r.paymentId);
    expect(rows).toEqual([{ status: "failed_final" }]);
    expect(await owed(r.paymentId)).toBe(70000);

    const items = await listNeedsAttention(db);
    expect(items).toContainEqual(
      expect.objectContaining({
        kind: "refund",
        name: "Chioma E.",
        amountKobo: 70000,
        reference: r.refundRef,
        paymentReference: r.reference,
      }),
    );
  });

  it("5 provider-failed refunds (hourly retries) end in failed_final, not an endless loop", async () => {
    const p = await makeUser();
    const pay = await owedPayment(p, 25000);
    const { error } = await db.from("fake_presets").insert({ kind: "refund", key: pay.reference });
    if (error) throw error;
    const s = spy();
    const t0 = at(NOW, 400);
    for (let k = 0; k < 7; k++) await runJobs(s.deps, at(t0, 61 * k), [refundsJob]);
    const { data: rows } = await db
      .from("refunds")
      .select("status, attempts")
      .eq("payment_id", pay.paymentId)
      .order("created_at");
    expect(rows).toEqual([
      { status: "failed", attempts: 1 },
      { status: "failed", attempts: 2 },
      { status: "failed", attempts: 3 },
      { status: "failed", attempts: 4 },
      { status: "failed_final", attempts: 5 },
    ]);
    expect(await owed(pay.paymentId)).toBe(25000);
    await db.from("fake_presets").delete().eq("kind", "refund").eq("key", pay.reference);
  });

  it("the 5th failed payout re-drive marks it failed_final; the money stays in transit for staff", async () => {
    const d = await makeUser({ driver: true, first: "Tunde", last: "Bello" });
    const t0 = at(NOW, 900);
    const p = await stuckPayout(d, 180000, t0);
    const s = spy({ transfer: down });
    for (let k = 1; k <= 4; k++) {
      await runJobs(s.deps, at(t0, 11 * k), [payoutsJob]);
      expect(await payoutRow(p.payoutId)).toMatchObject({ status: "pending", attempts: k });
    }
    await runJobs(s.deps, at(t0, 55), [payoutsJob]);
    expect(await payoutRow(p.payoutId)).toMatchObject({ status: "failed_final", attempts: 5 });
    await runJobs(s.deps, at(t0, 200), [payoutsJob]);
    expect(s.calls.lookupTransfer.filter((x) => x === p.transferRef)).toHaveLength(5);
    expect(await inTransit(d)).toBe(180000);
    const { data: all } = await db.from("payouts").select("id").eq("driver_id", d);
    expect(all).toHaveLength(1);

    const items = await listNeedsAttention(db);
    expect(items).toContainEqual(
      expect.objectContaining({ kind: "payout", name: "Tunde B.", amountKobo: 180000, reference: p.transferRef }),
    );
  });
});

describe("emergency SMS limit", () => {
  it("after 3 presses within 60 min the 4th texts no contact, but admins still get SMS and push and the alert is recorded", async () => {
    const u = await makeUser();
    const contact = `2348${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
    const { error } = await db.from("emergency_contacts").insert({ user_id: u, name: "Mum", phone: contact });
    if (error) throw error;
    const admin = await makeUser({ first: "Staff", last: "One" });
    const { error: ae } = await db.from("profiles").update({ is_admin: true, status: "active" }).eq("id", admin);
    if (ae) throw ae;
    const t0 = at(NOW, 1000);
    const deps = (now: Date) => ({ db, notifier: new FakeNotifier(db), now: () => now });
    const smsTo = async () =>
      (await db.from("fake_outbox").select("id").eq("channel", "sms").eq("to_phone", contact)).data!.length;

    for (const m of [0, 10, 20]) {
      expect(await raiseEmergency(deps(at(t0, m)), u, {})).toEqual({ ok: true, contactsAlerted: 1 });
    }
    expect(await smsTo()).toBe(3);
    const pushes = async () =>
      (await db.from("fake_outbox").select("id").eq("channel", "push").eq("to_user", admin)).data!.length;
    const pushesBefore = await pushes();
    const { data: ap } = await db.from("profiles").select("phone").eq("id", admin).single();
    const adminSms = async () =>
      (await db.from("fake_outbox").select("id").eq("channel", "sms").eq("to_phone", ap!.phone!)).data!.length;
    expect(await adminSms()).toBe(3);

    expect(await raiseEmergency(deps(at(t0, 59)), u, {})).toEqual({ ok: true, contactsAlerted: 0 });
    expect(await smsTo()).toBe(3);
    const { data: alerts } = await db.from("emergency_alerts").select("id").eq("user_id", u);
    expect(alerts).toHaveLength(4);
    expect(await pushes()).toBe(pushesBefore + 1);
    // staff SMS is a safety channel: the limit covers the user's contacts only
    expect(await adminSms()).toBe(4);

    // 61 minutes after the first press the window has room again
    expect(await raiseEmergency(deps(at(t0, 61)), u, {})).toEqual({ ok: true, contactsAlerted: 1 });
    expect(await smsTo()).toBe(4);
  });
});
