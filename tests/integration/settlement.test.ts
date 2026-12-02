import { randomInt } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { FakeMapsProvider } from "@/features/maps/fake-provider";
import { FakeNotifier } from "@/features/notify/fake-notifier";
import { postTrip, type NewTripInput } from "@/features/trips/post-trip";
import { FakePaymentProvider } from "@/features/booking/payments/fake-provider";
import { confirmPayment } from "@/features/booking/confirm-payment";
import { quoteBooking, type BookingPeriod } from "@/features/booking/quote";
import { startBooking } from "@/features/booking/start-booking";
import { startTrip } from "@/features/tripday/start";
import { boardPassenger } from "@/features/tripday/boarding";
import { arriveAtStop, markNoShow, dropOff } from "@/features/tripday/stops";
import { endTrip } from "@/features/tripday/end";
import { runJobs } from "@/features/jobs/run";
import { releaseJob } from "@/features/jobs/release";
import { refundsJob } from "@/features/jobs/refunds";
import { payoutsJob } from "@/features/jobs/payouts";
import { getDriverEarnings } from "@/features/settlement/earnings";
import { retryPayout } from "@/features/settlement/payouts";
import { cancelBookingAsPassenger } from "@/features/cancel/cancel";
import { decideRequest } from "@/features/requests/requests";
import { deleteUserAndData } from "../../scripts/delete-user-core";

const db = createClient<Database>(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  {
    auth: { persistSession: false, autoRefreshToken: false },
  },
);
const created: string[] = [];
const maps = new FakeMapsProvider();
const payments = new FakePaymentProvider(db);
const NOW = new Date("2026-12-02T09:00:00Z");
const MIN = 60_000;

async function makeUser(opts: { driver?: boolean } = {}): Promise<string> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  const { data, error } = await db.auth.admin.createUser({
    phone,
    phone_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("no user");
  created.push(data.user.id);
  const { error: e } = await db
    .from("profiles")
    .update({
      first_name: opts.driver ? "Bisi" : "Ada",
      last_name: opts.driver ? "Lawal" : "Okafor",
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
    });
    if (e2) throw e2;
  }
  return data.user.id;
}

const base: NewTripInput = {
  kind: "one_off",
  oneOffDate: "2026-12-03",
  placeIds: ["gbagada-2", "yaba", "marina"],
  departureTime: "06:45",
  seatsOffered: 3,
  ratePerKmKobo: 4000,
  womenOnly: false,
  noSmoking: true,
  hasAc: true,
  quietRide: false,
};
async function post(
  driver: string,
  over: Partial<NewTripInput> = {},
  input: NewTripInput = base,
): Promise<string> {
  const r = await postTrip({ db, maps, now: () => NOW }, driver, {
    ...input,
    ...over,
  });
  if (!r.ok) throw new Error(r.message);
  return r.tripId;
}
async function instances(tripId: string) {
  const { data } = await db
    .from("trip_instances")
    .select("id, departure_at, status")
    .eq("trip_id", tripId)
    .order("departure_at");
  return data!;
}
async function pay(
  passenger: string,
  instanceId: string,
  period: BookingPeriod = "day",
  now: Date = NOW,
) {
  const req = { instanceId, pickupPosition: 0, dropoffPosition: 2, period };
  const q = await quoteBooking({ db, now: () => now }, passenger, req);
  if (!q.ok) throw new Error(q.message);
  const r = await startBooking({ db, payments, now: () => now }, passenger, {
    ...req,
    expectedTotalKobo: q.quote.totalKobo,
  });
  if (!r.ok) throw new Error(r.message);
  const reference = (r as { reference: string }).reference;
  await db
    .from("fake_payment_charges")
    .insert({ reference, status: "success", amount_kobo: q.quote.totalKobo });
  const notifier = new FakeNotifier(db);
  await confirmPayment({ db, payments, notifier, now: () => now }, reference);
  const { data: p } = await db
    .from("payments")
    .select("id")
    .eq("reference", reference)
    .single();
  const { data: rows } = await db
    .from("bookings")
    .select(
      "id, status, boarding_code, request_expires_at, seat_price_kobo, trip_instance_id",
    )
    .eq("payment_id", p!.id);
  return {
    paymentId: p!.id,
    reference,
    bookings: rows!,
    total: q.quote.totalKobo,
  };
}
const deps = (now: Date) => ({
  db,
  notifier: new FakeNotifier(db),
  now: () => now,
});

afterEach(async () => {
  // A leftover verified bank account would make later payout jobs pay these (anonymised) test drivers.
  await db
    .from("driver_applications")
    .update({ bank_verified_at: null })
    .in("user_id", created);
  for (const id of created.splice(0))
    await deleteUserAndData(db, id, new FakeNotifier(db));
});

async function setup(
  n = 1,
  opts: { approve?: boolean; payAt?: number; rate?: number } = {},
) {
  const driver = await makeUser({ driver: true });
  // Departs earlier than every other test file's trips, so the global jobs below never touch their data.
  const tripId = await post(driver, {
    oneOffDate: "2026-12-02",
    departureTime: "10:30",
    ratePerKmKobo: opts.rate ?? 4000,
    ...(opts.approve ? { bookingMode: "approve" as const } : {}),
  });
  const [inst] = await instances(tripId);
  const dep = new Date(inst.departure_at);
  const passengers: Array<{
    id: string;
    bookingId: string;
    paymentId: string;
    code: string;
    seat: number;
    fee: number;
  }> = [];
  for (let k = 0; k < n; k++) {
    const p = await makeUser();
    const { bookings, paymentId } = await pay(
      p,
      inst.id,
      "day",
      opts.payAt === undefined ? NOW : at(dep, opts.payAt),
    );
    const { data: b } = await db
      .from("bookings")
      .select("booking_fee_kobo")
      .eq("id", bookings[0].id)
      .single();
    passengers.push({
      id: p,
      bookingId: bookings[0].id,
      paymentId,
      code: bookings[0].boarding_code!,
      seat: Number(bookings[0].seat_price_kobo),
      fee: Number(b!.booking_fee_kobo),
    });
  }
  return { driver, tripId, inst, dep, passengers };
}
const at = (dep: Date, minutes: number) =>
  new Date(dep.getTime() + minutes * MIN);
const jobDeps = () => ({ db, notifier: new FakeNotifier(db), payments });
const SETTLE = [releaseJob, refundsJob, payoutsJob];
const BONUS = 100000;
const iso = (d: Date) => d.toISOString();

async function bal(filter: Record<string, string>, account: string) {
  let q = db
    .from("ledger_entries")
    .select("credit_kobo, debit_kobo")
    .eq("account", account);
  for (const [k, v] of Object.entries(filter)) q = q.eq(k, v);
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).reduce(
    (a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo),
    0,
  );
}
const available = (driver: string) =>
  bal({ driver_id: driver }, "driver_available");
const payable = (bookingId: string) =>
  bal({ booking_id: bookingId }, "driver_payable");
const refundOwed = (paymentId: string) =>
  bal({ payment_id: paymentId }, "refund_payable");

async function runTrip(
  s: Awaited<ReturnType<typeof setup>>,
  ride: number[],
): Promise<Date> {
  await startTrip(deps(at(s.dep, 0)), s.driver, s.inst.id);
  for (const k of ride) {
    const r = await boardPassenger(
      deps(at(s.dep, 1)),
      s.driver,
      s.inst.id,
      s.passengers[k].code,
    );
    expect(r.ok).toBe(true);
  }
  const end = at(s.dep, 40);
  for (const k of ride) {
    expect(
      (await dropOff(deps(end), s.driver, s.passengers[k].bookingId)).ok,
    ).toBe(true);
  }
  return end;
}
async function withBank(driver: string, verified = true) {
  const { error } = await db
    .from("driver_applications")
    .update({
      bank_code: "058",
      bank_account_number: `01${randomInt(10000000, 99999999)}`,
      bank_account_name: "Bisi Lawal",
      bank_verified_at: verified ? NOW.toISOString() : null,
    })
    .eq("user_id", driver);
  if (error) throw error;
}
/** Credits a driver's available balance directly (balanced against platform_fees). */
async function credit(driver: string, kobo: number) {
  const txn = crypto.randomUUID();
  const { error } = await db.from("ledger_entries").insert([
    {
      txn_id: txn,
      account: "driver_available",
      driver_id: driver,
      credit_kobo: kobo,
      debit_kobo: 0,
    },
    { txn_id: txn, account: "platform_fees", debit_kobo: kobo, credit_kobo: 0 },
  ]);
  if (error) throw error;
}
async function payoutsOf(driver: string) {
  const { data } = await db
    .from("payouts")
    .select("id, amount_kobo, status, transfer_ref, failure_reason")
    .eq("driver_id", driver)
    .order("created_at");
  return data ?? [];
}

describe("release after the instance ends", () => {
  it("is not released at +119 min, is at +120, and a second release returns 0", async () => {
    const s = await setup();
    const end = await runTrip(s, [0]);
    const p = s.passengers[0];
    expect(await payable(p.bookingId)).toBe(p.seat);
    await runJobs(jobDeps(), at(end, 119), [releaseJob]);
    expect(await payable(p.bookingId)).toBe(p.seat);
    expect(await available(s.driver)).toBe(0);
    const r = await runJobs(jobDeps(), at(end, 120), [releaseJob]);
    expect(r.release).toBeGreaterThanOrEqual(1);
    expect(await payable(p.bookingId)).toBe(0);
    expect(await available(s.driver)).toBe(p.seat);
    const { data: b } = await db
      .from("bookings")
      .select("released_at")
      .eq("id", p.bookingId)
      .single();
    expect(b!.released_at).not.toBeNull();
    const again = await db.rpc("release_booking", {
      p_booking: p.bookingId,
      p_now: iso(at(end, 130)),
    });
    expect(Number(again.data)).toBe(0);
    expect(await available(s.driver)).toBe(p.seat);
  });

  it("releases a no-show booking's seat to the driver but never a not_boarded one", async () => {
    const s = await setup(3);
    await startTrip(deps(at(s.dep, 0)), s.driver, s.inst.id);
    await boardPassenger(
      deps(at(s.dep, 1)),
      s.driver,
      s.inst.id,
      s.passengers[0].code,
    );
    const xy = (await db.rpc("trip_stops_xy", { p_trip: s.tripId })).data!.find(
      (r) => r.stop_position === 0,
    )!;
    await arriveAtStop(deps(at(s.dep, 2)), s.driver, s.inst.id, 0, {
      lat: xy.lat + 0.00045,
      lng: xy.lng,
    });
    expect(
      (
        await markNoShow(
          deps(at(s.dep, 8)),
          s.driver,
          s.passengers[1].bookingId,
        )
      ).ok,
    ).toBe(true);
    // passenger 2 stays confirmed; ending the trip makes it not_boarded
    expect((await endTrip(deps(at(s.dep, 40)), s.driver, s.inst.id)).ok).toBe(
      true,
    );
    await runJobs(jobDeps(), at(s.dep, 40 + 120), [releaseJob]);
    expect(await payable(s.passengers[0].bookingId)).toBe(0);
    expect(await payable(s.passengers[1].bookingId)).toBe(0);
    expect(await payable(s.passengers[2].bookingId)).toBe(s.passengers[2].seat);
    expect(await available(s.driver)).toBe(
      s.passengers[0].seat + s.passengers[1].seat,
    );
  });

  it("releases the remaining 50% of a half-cancelled booking after the instance ends", async () => {
    const s = await setup(1, { payAt: -400 });
    const p = s.passengers[0];
    const c = await cancelBookingAsPassenger(
      deps(at(s.dep, -300)),
      p.id,
      p.bookingId,
    );
    expect(c).toMatchObject({ ok: true });
    const left = p.seat - Math.floor(p.seat / 2);
    expect(await payable(p.bookingId)).toBe(left);
    await startTrip(deps(at(s.dep, 0)), s.driver, s.inst.id);
    expect((await endTrip(deps(at(s.dep, 30)), s.driver, s.inst.id)).ok).toBe(
      true,
    );
    await runJobs(jobDeps(), at(s.dep, 30 + 119), [releaseJob]);
    expect(await available(s.driver)).toBe(0);
    await runJobs(jobDeps(), at(s.dep, 30 + 120), [releaseJob]);
    expect(await payable(p.bookingId)).toBe(0);
    expect(await available(s.driver)).toBe(left);
  });

  it("skips a disputed booking until the dispute is cleared", async () => {
    const s = await setup();
    const end = await runTrip(s, [0]);
    const p = s.passengers[0];
    await db
      .from("bookings")
      .update({ disputed_at: iso(end) })
      .eq("id", p.bookingId);
    await runJobs(jobDeps(), at(end, 500), [releaseJob]);
    expect(await available(s.driver)).toBe(0);
    await db
      .from("bookings")
      .update({ disputed_at: null })
      .eq("id", p.bookingId);
    await runJobs(jobDeps(), at(end, 500), [releaseJob]);
    expect(await available(s.driver)).toBe(p.seat);
  });
});

describe("payouts", () => {
  it("pays ₦1,300 in one payout, marks it paid and empties driver_available; ₦900 is not paid", async () => {
    const rich = await makeUser({ driver: true });
    const poor = await makeUser({ driver: true });
    await withBank(rich);
    await withBank(poor);
    await credit(rich, 130000);
    await credit(poor, 90000);
    const r = await runJobs(jobDeps(), NOW, [payoutsJob]);
    expect(r.payouts).toBeGreaterThanOrEqual(1);
    const ps = await payoutsOf(rich);
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({ amount_kobo: 130000, status: "paid" });
    expect(await available(rich)).toBe(0);
    expect(await bal({ driver_id: rich }, "transfers_in_transit")).toBe(0);
    expect(await payoutsOf(poor)).toHaveLength(0);
    expect(await available(poor)).toBe(90000);
    const { data: n } = await db
      .from("notifications")
      .select("kind, body")
      .eq("user_id", rich);
    expect(n!.find((x) => x.kind === "payout_sent")!.body).toContain("₦1,300");
    const { data: ft } = await db
      .from("fake_transfers")
      .select("status")
      .eq("transfer_ref", ps[0].transfer_ref);
    expect(ft).toEqual([{ status: "success" }]);
  });

  it("does not pay a driver without a verified bank account", async () => {
    const d = await makeUser({ driver: true });
    await withBank(d, false);
    await credit(d, 200000);
    await runJobs(jobDeps(), NOW, [payoutsJob]);
    expect(await payoutsOf(d)).toHaveLength(0);
  });

  it("a failed transfer marks the payout failed and returns the money; admin retry starts a new payout", async () => {
    const d = await makeUser({ driver: true });
    await withBank(d);
    await credit(d, 150000);
    const { data: app } = await db
      .from("driver_applications")
      .select("bank_account_number")
      .eq("user_id", d)
      .single();
    await db
      .from("fake_presets")
      .insert({ kind: "transfer", key: app!.bank_account_number! });
    await runJobs(jobDeps(), NOW, [payoutsJob]);
    let ps = await payoutsOf(d);
    expect(ps).toHaveLength(1);
    expect(ps[0].status).toBe("failed");
    expect(ps[0].failure_reason).toBeTruthy();
    expect(await available(d)).toBe(150000);
    expect(await bal({ driver_id: d }, "transfers_in_transit")).toBe(0);
    // Task 8 M5: the driver is told the payout failed
    const { data: pf } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", d)
      .eq("kind", "payout_failed");
    expect(pf).toHaveLength(1);
    // the job does not loop on a failed payout
    await runJobs(jobDeps(), at(NOW, 5), [payoutsJob]);
    expect(await payoutsOf(d)).toHaveLength(1);
    // retry after the cause is fixed: a NEW payout with a new ref
    await db.from("fake_presets").delete().eq("key", app!.bank_account_number!);
    const r = await retryPayout({ ...jobDeps(), now: () => at(NOW, 10) }, d);
    expect(r).toEqual({ ok: true });
    ps = await payoutsOf(d);
    expect(ps).toHaveLength(2);
    expect(ps[0].status).toBe("failed");
    expect(ps[1].status).toBe("paid");
    expect(ps[1].transfer_ref).not.toBe(ps[0].transfer_ref);
    expect(await available(d)).toBe(0);
  });

  it("start_payout refuses a second payout while one is pending and finish_payout only finishes pending ones", async () => {
    const d = await makeUser({ driver: true });
    await credit(d, 300000);
    const a = await db.rpc("start_payout", {
      p_driver: d,
      p_amount: 100000,
      p_ref: `t_${crypto.randomUUID()}`,
      p_now: iso(NOW),
    });
    expect(a.error).toBeNull();
    const b = await db.rpc("start_payout", {
      p_driver: d,
      p_amount: 100000,
      p_ref: `t_${crypto.randomUUID()}`,
      p_now: iso(NOW),
    });
    expect(b.error?.message).toContain("PAYOUT_PENDING");
    const over = await db.rpc("finish_payout", {
      p_payout: a.data as string,
      p_ok: true,
      p_reason: "",
      p_now: iso(NOW),
    });
    expect(over.error).toBeNull();
    const twice = await db.rpc("finish_payout", {
      p_payout: a.data as string,
      p_ok: false,
      p_reason: "x",
      p_now: iso(NOW),
    });
    expect(twice.error?.message).toContain("NOT_PENDING");
    const tooMuch = await db.rpc("start_payout", {
      p_driver: d,
      p_amount: 300000,
      p_ref: `t_${crypto.randomUUID()}`,
      p_now: iso(NOW),
    });
    expect(tooMuch.error?.message).toContain("INSUFFICIENT");
    expect(await available(d)).toBe(200000);
  });
});

describe("refunds", () => {
  it("pays every refund_payable balance once: cancellation, decline and a refund_due payment", async () => {
    // 1. cancelled 13 h ahead: full refund
    const a = await setup(1, { payAt: -900 });
    const cancel = await cancelBookingAsPassenger(
      deps(at(a.dep, -800)),
      a.passengers[0].id,
      a.passengers[0].bookingId,
    );
    expect(cancel).toMatchObject({ ok: true });
    // 2. declined request
    const b = await setup(1, { approve: true });
    const dec = await decideRequest(
      deps(at(NOW, 5)),
      b.driver,
      b.passengers[0].paymentId,
      false,
    );
    expect(dec).toMatchObject({ ok: true });
    // 3. paid after the hold lapsed: refund_due (Phase 2 path)
    const c = await setup(0);
    const pc = await makeUser();
    const req = {
      instanceId: c.inst.id,
      pickupPosition: 0,
      dropoffPosition: 2,
      period: "day" as BookingPeriod,
    };
    const q = await quoteBooking({ db, now: () => NOW }, pc, req);
    if (!q.ok) throw new Error(q.message);
    const sb = await startBooking({ db, payments, now: () => NOW }, pc, {
      ...req,
      expectedTotalKobo: q.quote.totalKobo,
    });
    if (!sb.ok) throw new Error(sb.message);
    const reference = (sb as { reference: string }).reference;
    await db
      .from("fake_payment_charges")
      .insert({ reference, status: "success", amount_kobo: q.quote.totalKobo });
    const out = await confirmPayment(
      { db, payments, notifier: new FakeNotifier(db), now: () => at(NOW, 60) },
      reference,
    );
    expect(out.status).toBe("refund_due");
    const { data: pay3 } = await db
      .from("payments")
      .select("id")
      .eq("reference", reference)
      .single();

    const ids = [
      a.passengers[0].paymentId,
      b.passengers[0].paymentId,
      pay3!.id,
    ];
    const owed = [];
    for (const id of ids) {
      const o = await refundOwed(id);
      expect(o).toBeGreaterThan(0);
      owed.push(o);
    }
    const r = await runJobs(jobDeps(), at(NOW, 120), [refundsJob]);
    expect(r.refunds).toBeGreaterThanOrEqual(3);
    for (let i = 0; i < ids.length; i++) {
      expect(await refundOwed(ids[i])).toBe(0);
      const { data: rf } = await db
        .from("refunds")
        .select("amount_kobo, status, provider_ref")
        .eq("payment_id", ids[i]);
      expect(rf).toHaveLength(1);
      expect(rf![0]).toMatchObject({
        amount_kobo: owed[i],
        status: "succeeded",
      });
      expect(rf![0].provider_ref).toBeTruthy();
      const { data: cash } = await db
        .from("ledger_entries")
        .select("credit_kobo")
        .eq("payment_id", ids[i])
        .eq("account", "paystack_cash")
        .gt("credit_kobo", 0);
      expect(cash!.map((x) => Number(x.credit_kobo))).toEqual([owed[i]]);
    }
    const { data: n } = await db
      .from("notifications")
      .select("kind, body")
      .eq("user_id", a.passengers[0].id);
    expect(n!.find((x) => x.kind === "refund_sent")!.body).toMatch(
      /^₦[\d,]+ refunded to your card/,
    );
    // a rerun refunds nothing more for these payments
    await runJobs(jobDeps(), at(NOW, 180), [refundsJob]);
    for (const id of ids) {
      const { data: rf } = await db
        .from("refunds")
        .select("id")
        .eq("payment_id", id);
      expect(rf).toHaveLength(1);
    }
  });

  it("a failed refund records no ledger, keeps the balance owed and is not retried for an hour", async () => {
    const a = await setup(1, { payAt: -900 });
    await cancelBookingAsPassenger(
      deps(at(a.dep, -800)),
      a.passengers[0].id,
      a.passengers[0].bookingId,
    );
    const pid = a.passengers[0].paymentId;
    const owed = await refundOwed(pid);
    const { data: pr } = await db
      .from("payments")
      .select("reference")
      .eq("id", pid)
      .single();
    await db
      .from("fake_presets")
      .insert({ kind: "refund", key: pr!.reference });
    const t = at(NOW, 200);
    await runJobs(jobDeps(), t, [refundsJob]);
    expect(await refundOwed(pid)).toBe(owed);
    let { data: rf } = await db
      .from("refunds")
      .select("status")
      .eq("payment_id", pid);
    expect(rf).toEqual([{ status: "failed" }]);
    await runJobs(jobDeps(), at(t, 59), [refundsJob]);
    ({ data: rf } = await db
      .from("refunds")
      .select("status")
      .eq("payment_id", pid));
    expect(rf).toHaveLength(1);
    await db.from("fake_presets").delete().eq("key", pr!.reference);
    await runJobs(jobDeps(), at(t, 61), [refundsJob]);
    expect(await refundOwed(pid)).toBe(0);
    ({ data: rf } = await db
      .from("refunds")
      .select("status")
      .eq("payment_id", pid)
      .order("created_at"));
    expect(rf).toEqual([{ status: "failed" }, { status: "succeeded" }]);
  });

  it("start_refund claims once: a pending refund blocks a second claim", async () => {
    const a = await setup(1, { payAt: -900 });
    await cancelBookingAsPassenger(
      deps(at(a.dep, -800)),
      a.passengers[0].id,
      a.passengers[0].bookingId,
    );
    const pid = a.passengers[0].paymentId;
    const first = await db.rpc("start_refund", {
      p_payment: pid,
      p_refund_ref: `r_${crypto.randomUUID()}`,
      p_now: iso(NOW),
    });
    const second = await db.rpc("start_refund", {
      p_payment: pid,
      p_refund_ref: `r_${crypto.randomUUID()}`,
      p_now: iso(NOW),
    });
    expect(Number(first.data)).toBeGreaterThan(0);
    expect(Number(second.data)).toBe(0);
  });
});

describe("concurrency and the ledger", () => {
  it("two overlapping job runs release, refund and pay out each item exactly once", async () => {
    const s = await setup(2);
    await withBank(s.driver);
    await credit(s.driver, BONUS); // a seat alone is below the payout minimum
    const end = await runTrip(s, [0]); // passenger 1 stays confirmed, so the trip keeps running
    expect((await endTrip(deps(at(end, 1)), s.driver, s.inst.id)).ok).toBe(
      true,
    );
    const drv = await setup(1, { payAt: -900 });
    await cancelBookingAsPassenger(
      deps(at(drv.dep, -800)),
      drv.passengers[0].id,
      drv.passengers[0].bookingId,
    );
    const refundPay = drv.passengers[0].paymentId;
    const owed = await refundOwed(refundPay);
    const t = at(end, 130);
    const [r1, r2] = await Promise.all([
      runJobs(jobDeps(), t, SETTLE),
      runJobs(jobDeps(), t, SETTLE),
    ]);
    expect(r1).toBeDefined();
    expect(r2).toBeDefined();
    const p0 = s.passengers[0];
    // one release
    const { data: rel } = await db
      .from("ledger_entries")
      .select("credit_kobo")
      .eq("booking_id", p0.bookingId)
      .eq("account", "driver_available");
    expect(rel).toHaveLength(1);
    expect(await payable(p0.bookingId)).toBe(0);
    // one refund
    const { data: rf } = await db
      .from("refunds")
      .select("amount_kobo, status")
      .eq("payment_id", refundPay);
    expect(rf).toEqual([{ amount_kobo: owed, status: "succeeded" }]);
    expect(await refundOwed(refundPay)).toBe(0);
    // one payout of the released seat
    const ps = await payoutsOf(s.driver);
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({
      amount_kobo: p0.seat + BONUS,
      status: "paid",
    });
    expect(await available(s.driver)).toBe(0);
    const { data: ft } = await db
      .from("fake_transfers")
      .select("transfer_ref")
      .eq("transfer_ref", ps[0].transfer_ref);
    expect(ft).toHaveLength(1);
  });

  it("debits equal credits across the whole ledger, and driver earnings add up", async () => {
    const s = await setup();
    await withBank(s.driver);
    await credit(s.driver, BONUS);
    const end = await runTrip(s, [0]);
    const e0 = await getDriverEarnings(db, s.driver);
    expect(e0).toMatchObject({
      pendingKobo: s.passengers[0].seat,
      availableKobo: BONUS,
      paidOutKobo: 0,
    });
    expect(e0.recent[0]).toMatchObject({
      amountKobo: s.passengers[0].seat,
      state: "pending",
      passenger: "Ada O.",
    });
    await runJobs(jobDeps(), at(end, 120), [releaseJob]);
    const e1 = await getDriverEarnings(db, s.driver);
    expect(e1).toMatchObject({
      pendingKobo: 0,
      availableKobo: BONUS + s.passengers[0].seat,
    });
    expect(e1.recent[0].state).toBe("available");
    await runJobs(jobDeps(), at(end, 121), [payoutsJob]);
    const e2 = await getDriverEarnings(db, s.driver);
    expect(e2).toMatchObject({
      pendingKobo: 0,
      availableKobo: 0,
      paidOutKobo: BONUS + s.passengers[0].seat,
    });
    expect(e2.recent[0].state).toBe("paid");
    const { data: totals, error } = await db.rpc("ledger_totals");
    expect(error).toBeNull();
    const d = totals!.reduce((x, r) => x + Number(r.debit_kobo), 0);
    const c = totals!.reduce((x, r) => x + Number(r.credit_kobo), 0);
    expect(d).toBeGreaterThan(0);
    expect(d).toBe(c);
  });
});

/** Calls the real fake provider (so the outcome is recorded) and then throws, as if the response was lost. */
function lostResponse() {
  let thrown = false;
  const flaky: typeof payments = Object.create(payments);
  flaky.refund = async (i) => {
    const r = await payments.refund(i);
    if (!thrown) {
      thrown = true;
      throw new Error("network down");
    }
    return r;
  };
  flaky.transfer = async (i) => {
    const r = await payments.transfer(i);
    if (!thrown) {
      thrown = true;
      throw new Error("network down");
    }
    return r;
  };
  return { db, notifier: new FakeNotifier(db), payments: flaky };
}

describe("stuck pending rows are re-driven", () => {
  it("a refund whose provider call threw is finalised once at +11 min, with the original ref", async () => {
    const a = await setup(1, { payAt: -900 });
    await cancelBookingAsPassenger(
      deps(at(a.dep, -800)),
      a.passengers[0].id,
      a.passengers[0].bookingId,
    );
    const pid = a.passengers[0].paymentId;
    const owed = await refundOwed(pid);
    const t = at(NOW, 300);
    await runJobs(lostResponse(), t, [refundsJob]);
    const { data: first } = await db
      .from("refunds")
      .select("refund_ref, status")
      .eq("payment_id", pid);
    expect(first).toEqual([expect.objectContaining({ status: "pending" })]);
    expect(await refundOwed(pid)).toBe(owed);
    await runJobs(jobDeps(), at(t, 9), [refundsJob]);
    expect(
      (await db.from("refunds").select("status").eq("payment_id", pid)).data,
    ).toEqual([{ status: "pending" }]);
    // two runners at +11 min: exactly one finalisation
    await Promise.all([
      runJobs(jobDeps(), at(t, 11), [refundsJob]),
      runJobs(jobDeps(), at(t, 11), [refundsJob]),
    ]);
    const ref = first![0].refund_ref;
    const { data: rf } = await db
      .from("refunds")
      .select("refund_ref, status, amount_kobo, attempts")
      .eq("payment_id", pid);
    expect(rf).toEqual([
      expect.objectContaining({
        refund_ref: ref,
        status: "succeeded",
        amount_kobo: owed,
      }),
    ]);
    expect(await refundOwed(pid)).toBe(0);
    const { data: fake } = await db
      .from("fake_refunds")
      .select("refund_ref")
      .eq("refund_ref", ref);
    expect(fake).toHaveLength(1);
    const { data: cash } = await db
      .from("ledger_entries")
      .select("credit_kobo")
      .eq("payment_id", pid)
      .eq("account", "paystack_cash")
      .gt("credit_kobo", 0);
    expect(cash!.map((x) => Number(x.credit_kobo))).toEqual([owed]);
    const { data: n } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", a.passengers[0].id)
      .eq("kind", "refund_sent");
    expect(n).toHaveLength(1);
  });

  it("a payout whose transfer call threw is finalised once at +11 min, with the original ref", async () => {
    const d = await makeUser({ driver: true });
    await withBank(d);
    await credit(d, 150000);
    const t = at(NOW, 400);
    await runJobs(lostResponse(), t, [payoutsJob]);
    const [p1] = await payoutsOf(d);
    expect(p1.status).toBe("pending");
    expect(await bal({ driver_id: d }, "transfers_in_transit")).toBe(150000);
    await runJobs(jobDeps(), at(t, 9), [payoutsJob]);
    expect((await payoutsOf(d))[0].status).toBe("pending");
    await Promise.all([
      runJobs(jobDeps(), at(t, 11), [payoutsJob]),
      runJobs(jobDeps(), at(t, 11), [payoutsJob]),
    ]);
    const ps = await payoutsOf(d);
    expect(ps).toHaveLength(1);
    expect(ps[0]).toMatchObject({
      status: "paid",
      transfer_ref: p1.transfer_ref,
      amount_kobo: 150000,
    });
    expect(await bal({ driver_id: d }, "transfers_in_transit")).toBe(0);
    expect(await available(d)).toBe(0);
    const { data: ft } = await db
      .from("fake_transfers")
      .select("transfer_ref")
      .eq("transfer_ref", p1.transfer_ref);
    expect(ft).toHaveLength(1);
    const { data: n } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", d)
      .eq("kind", "payout_sent");
    expect(n).toHaveLength(1);
  });
});

describe("fix round 2", () => {
  it("a payout re-drive uses the bank details stored at start, not the current ones", async () => {
    const d = await makeUser({ driver: true });
    await withBank(d);
    await credit(d, 150000);
    const { data: before } = await db
      .from("driver_applications")
      .select("bank_account_number")
      .eq("user_id", d)
      .single();
    const t = at(NOW, 500);
    await runJobs(lostResponse(), t, [payoutsJob]);
    const [p1] = await payoutsOf(d);
    expect(p1.status).toBe("pending");
    // the driver changes their account while the payout is stuck, and the new one is set to fail
    await db
      .from("driver_applications")
      .update({ bank_account_number: "0999999999", bank_code: "044" })
      .eq("user_id", d);
    await db
      .from("fake_presets")
      .insert({ kind: "transfer", key: "0999999999" });
    await runJobs(jobDeps(), at(t, 11), [payoutsJob]);
    await db.from("fake_presets").delete().eq("key", "0999999999");
    const [p2] = await payoutsOf(d);
    expect(p2.status).toBe("paid");
    const { data: stored } = await db
      .from("payouts")
      .select("bank_account_number, bank_code")
      .eq("id", p2.id)
      .single();
    expect(stored).toEqual({
      bank_account_number: before!.bank_account_number,
      bank_code: "058",
    });
  });

  it("earnings recent returns the 30 newest earned bookings in descending order", async () => {
    const s = await setup();
    const rider = s.passengers[0].id;
    const dates: string[] = [];
    for (let k = 1; k <= 33; k++)
      dates.push(new Date(Date.UTC(2027, 1, k)).toISOString());
    const { data: insts, error } = await db
      .from("trip_instances")
      .insert(
        dates.map((d) => ({
          trip_id: s.tripId,
          departure_at: d,
          seats_offered: 3,
          status: "completed",
        })),
      )
      .select("id, departure_at");
    expect(error).toBeNull();
    for (const [i, inst] of insts!.entries()) {
      const { data: pay } = await db
        .from("payments")
        .insert({
          reference: `ss_e30_${crypto.randomUUID()}`,
          passenger_id: rider,
          amount_kobo: 10500,
          provider: "fake",
          status: "success",
        })
        .select("id")
        .single();
      const { data: b, error: be } = await db
        .from("bookings")
        .insert({
          payment_id: pay!.id,
          trip_instance_id: inst.id,
          passenger_id: rider,
          pickup_position: 0,
          dropoff_position: 2,
          segment_m: 1000,
          seat_price_kobo: 10000 + i,
          booking_fee_kobo: 500,
          status: "completed",
          hold_expires_at: iso(NOW),
        })
        .select("id")
        .single();
      expect(be).toBeNull();
      const txn = crypto.randomUUID();
      const { error: le } = await db.from("ledger_entries").insert([
        {
          txn_id: txn,
          account: "paystack_cash",
          payment_id: pay!.id,
          debit_kobo: 10500 + i,
          credit_kobo: 0,
        },
        {
          txn_id: txn,
          account: "driver_payable",
          driver_id: s.driver,
          booking_id: b!.id,
          payment_id: pay!.id,
          credit_kobo: 10000 + i,
          debit_kobo: 0,
        },
        {
          txn_id: txn,
          account: "platform_fees",
          booking_id: b!.id,
          payment_id: pay!.id,
          credit_kobo: 500,
          debit_kobo: 0,
        },
      ]);
      expect(le).toBeNull();
    }
    const e = await getDriverEarnings(db, s.driver);
    expect(e.recent).toHaveLength(30);
    const times = e.recent.map((r) => r.date.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(times[0]).toBe(new Date(dates[32]).getTime());
    expect(times[29]).toBe(new Date(dates[3]).getTime());
    const { data: sum } = await db.rpc("refunds_owed_summary");
    expect(sum).toHaveLength(1);
  });
});
