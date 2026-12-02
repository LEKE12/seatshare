import { randomInt } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { FakeMapsProvider } from "@/features/maps/fake-provider";
import { FakeNotifier } from "@/features/notify/fake-notifier";
import { postTrip, type NewTripInput } from "@/features/trips/post-trip";
import { FakePaymentProvider } from "@/features/booking/payments/fake-provider";
import { confirmPayment } from "@/features/booking/confirm-payment";
import { quoteBooking } from "@/features/booking/quote";
import { startBooking } from "@/features/booking/start-booking";
import { startTrip } from "@/features/tripday/start";
import { boardPassenger } from "@/features/tripday/boarding";
import { dropOff } from "@/features/tripday/stops";
import { runJobs } from "@/features/jobs/run";
import { releaseJob } from "@/features/jobs/release";
import { searchTrips } from "@/features/search/search";
import { accountBlockMessage } from "@/lib/auth/account-status";
import {
  rateBooking,
  DRIVER_TAGS,
  PASSENGER_TAGS,
} from "@/features/reviews/ratings";
import { fileReport, reportProblem } from "@/features/reviews/reports";
import { resolveDispute } from "@/features/reviews/disputes";
import { listQueue } from "@/features/admin/queue";
import { setUserStatus } from "@/features/admin/users";
import { assertAdmin, NotAdminError } from "@/features/admin/review";
import { listRateablePassengers } from "@/features/reviews/queries";
import { deleteUserAndData } from "../../scripts/delete-user-core";

const db = createClient<Database>(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);
const created: string[] = [];
const maps = new FakeMapsProvider();
const payments = new FakePaymentProvider(db);
const NOW = new Date("2026-12-02T09:00:00Z");
const MIN = 60_000;
const at = (d: Date, m: number) => new Date(d.getTime() + m * MIN);
const iso = (d: Date) => d.toISOString();

async function makeUser(
  opts: { driver?: boolean; admin?: boolean; first?: string } = {},
): Promise<string> {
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
      first_name: opts.first ?? (opts.driver ? "Bisi" : "Ada"),
      last_name: opts.driver ? "Lawal" : "Okafor",
      date_of_birth: "1990-01-01",
      gender: "female",
      verification_status: "verified",
      is_admin: opts.admin === true,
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
): Promise<string> {
  const r = await postTrip({ db, maps, now: () => NOW }, driver, {
    ...base,
    ...over,
  });
  if (!r.ok) throw new Error(r.message);
  return r.tripId;
}
const deps = (now: Date) => ({
  db,
  notifier: new FakeNotifier(db),
  now: () => now,
});

afterEach(async () => {
  for (const id of created.splice(0))
    await deleteUserAndData(db, id, new FakeNotifier(db));
});

/** A driver with one completed ride for one passenger (ended 40 min after departure). */
async function completedRide(over: Partial<NewTripInput> = {}) {
  const driver = await makeUser({ driver: true });
  const tripId = await post(driver, {
    oneOffDate: "2026-12-02",
    departureTime: "10:30",
    ...over,
  });
  const { data: insts } = await db
    .from("trip_instances")
    .select("id, departure_at")
    .eq("trip_id", tripId);
  const inst = insts![0];
  const dep = new Date(inst.departure_at);
  const passenger = await makeUser();
  const req = {
    instanceId: inst.id,
    pickupPosition: 0,
    dropoffPosition: 2,
    period: "day" as const,
  };
  const q = await quoteBooking({ db, now: () => NOW }, passenger, req);
  if (!q.ok) throw new Error(q.message);
  const r = await startBooking({ db, payments, now: () => NOW }, passenger, {
    ...req,
    expectedTotalKobo: q.quote.totalKobo,
  });
  if (!r.ok) throw new Error(r.message);
  const reference = (r as { reference: string }).reference;
  await db
    .from("fake_payment_charges")
    .insert({ reference, status: "success", amount_kobo: q.quote.totalKobo });
  await confirmPayment(
    { db, payments, notifier: new FakeNotifier(db), now: () => NOW },
    reference,
  );
  const { data: p } = await db
    .from("payments")
    .select("id")
    .eq("reference", reference)
    .single();
  const { data: bks } = await db
    .from("bookings")
    .select("id, boarding_code, seat_price_kobo, booking_fee_kobo")
    .eq("payment_id", p!.id);
  const b = bks![0];
  await startTrip(deps(at(dep, 0)), driver, inst.id);
  const board = await boardPassenger(
    deps(at(dep, 1)),
    driver,
    inst.id,
    b.boarding_code!,
  );
  expect(board.ok).toBe(true);
  const end = at(dep, 40);
  expect((await dropOff(deps(end), driver, b.id)).ok).toBe(true);
  return {
    driver,
    passenger,
    instId: inst.id,
    dep,
    end,
    bookingId: b.id,
    paymentId: p!.id,
    seat: Number(b.seat_price_kobo),
    fee: Number(b.booking_fee_kobo),
  };
}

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
async function ledgerBalanced(paymentId: string) {
  const { data: first } = await db.from("ledger_entries").select("txn_id").eq("payment_id", paymentId);
  const txns = [...new Set((first ?? []).map((r) => r.txn_id))];
  const { data } = await db
    .from("ledger_entries")
    .select("txn_id, debit_kobo, credit_kobo")
    .in("txn_id", txns);
  const byTxn = new Map<string, number>();
  for (const r of data ?? [])
    byTxn.set(
      r.txn_id,
      (byTxn.get(r.txn_id) ?? 0) + Number(r.debit_kobo) - Number(r.credit_kobo),
    );
  return [...byTxn.values()].every((v) => v === 0);
}
const d = (now: Date) => ({ db, now: () => now });

describe("ratings", () => {
  it("passenger rates the driver 5 and the stats show in search results", async () => {
    const r = await completedRide();
    const out = await rateBooking(d(at(r.end, 10)), r.passenger, r.bookingId, {
      stars: 5,
      tags: ["On time"],
    });
    expect(out).toEqual({ ok: true });
    const { data: st } = await db
      .from("profile_stats")
      .select("rating_avg, rating_count, trips_count")
      .eq("user_id", r.driver)
      .single();
    expect(st).toMatchObject({ rating_count: 1, trips_count: 1 });
    expect(Number(st!.rating_avg)).toBe(5);
    await post(r.driver); // a future trip so the driver shows up in search
    const res = await searchTrips(
      { db, maps, now: () => NOW },
      null,
      { fromPlaceId: "gbagada-2", toPlaceId: "marina", date: "2026-12-03" },
    );
    if (!res.ok) throw new Error(res.message);
    const mine = res.results.find((x) => x.driverName.startsWith("Bisi"))!;
    expect(mine.rating).toEqual({ avg: 5, trips: 1 });
  });

  it("a driver with no ratings or trips shows as new", async () => {
    const driver = await makeUser({ driver: true });
    await post(driver);
    const res = await searchTrips(
      { db, maps, now: () => NOW },
      null,
      { fromPlaceId: "gbagada-2", toPlaceId: "marina", date: "2026-12-03" },
    );
    if (!res.ok) throw new Error(res.message);
    expect(res.results[0].rating).toEqual({ avg: null, trips: 0 });
  });

  it("refuses a second rating, wrong-role tags, non-participants and late ratings", async () => {
    const r = await completedRide();
    const now = at(r.end, 10);
    expect(
      await rateBooking(d(now), r.passenger, r.bookingId, { stars: 4, tags: [] }),
    ).toEqual({ ok: true });
    expect(
      await rateBooking(d(now), r.passenger, r.bookingId, { stars: 3, tags: [] }),
    ).toEqual({ ok: false, message: "You've already rated this ride." });
    // a passenger tag used by the driver is fine, a driver tag used by a passenger is not (driver rating the passenger:)
    const bad = await rateBooking(d(now), r.driver, r.bookingId, {
      stars: 4,
      tags: ["Clean car"],
    });
    expect(bad.ok).toBe(false);
    const ok = await rateBooking(d(now), r.driver, r.bookingId, {
      stars: 4,
      tags: ["Polite"],
    });
    expect(ok).toEqual({ ok: true });
    const other = await makeUser();
    expect(
      (await rateBooking(d(now), other, r.bookingId, { stars: 4, tags: [] })).ok,
    ).toBe(false);
    expect(DRIVER_TAGS).toContain("Clean car");
    expect(PASSENGER_TAGS).toContain("Polite");
  });

  it("refuses a passenger using a driver-list tag against the driver role mismatch, and after 8 days", async () => {
    const r = await completedRide();
    const wrong = await rateBooking(d(at(r.end, 5)), r.passenger, r.bookingId, {
      stars: 5,
      tags: ["Polite"],
    });
    expect(wrong.ok).toBe(false);
    const late = await rateBooking(
      d(at(r.end, 8 * 24 * 60)),
      r.passenger,
      r.bookingId,
      { stars: 5, tags: ["On time"] },
    );
    expect(late.ok).toBe(false);
    const okSix = await rateBooking(
      d(at(r.end, 6 * 24 * 60)),
      r.passenger,
      r.bookingId,
      { stars: 5, tags: ["On time"] },
    );
    expect(okSix).toEqual({ ok: true });
  });

  it("masks phone numbers in comments and queues low ratings", async () => {
    const r = await completedRide();
    await rateBooking(d(at(r.end, 5)), r.passenger, r.bookingId, {
      stars: 2,
      comment: "Rude, call him on 08031234567",
      tags: ["Rude"],
    });
    const { data } = await db
      .from("ratings")
      .select("id, comment")
      .eq("booking_id", r.bookingId)
      .single();
    expect(data!.comment).not.toContain("08031234567");
    expect(data!.comment).toContain("[number hidden]");
    const q = await listQueue(db, at(r.end, 10));
    const item = q.find((i) => i.kind === "low_rating" && i.id === data!.id);
    expect(item).toBeTruthy();
    expect(item!.summary).toContain("2 stars");
    expect(item!.userName).toBe("Bisi L.");
  });
});

describe("reports", () => {
  it("refuses a non-participant, stores a participant's report masked and shows it in the queue", async () => {
    const r = await completedRide();
    const stranger = await makeUser();
    expect(
      (await fileReport(d(NOW), stranger, { bookingId: r.bookingId, reason: "safety" })).ok,
    ).toBe(false);
    const ok = await fileReport(d(NOW), r.passenger, {
      bookingId: r.bookingId,
      reason: "off_app_payment",
      details: "He asked me to pay 08031234567",
    });
    expect(ok).toEqual({ ok: true });
    const { data } = await db
      .from("reports")
      .select("id, reported_user_id, details, status")
      .eq("booking_id", r.bookingId)
      .single();
    expect(data).toMatchObject({ reported_user_id: r.driver, status: "open" });
    expect(data!.details).not.toContain("08031234567");
    const q = await listQueue(db, NOW);
    expect(q.some((i) => i.kind === "report" && i.id === data!.id)).toBe(true);
  });
});

describe("report a problem and disputes", () => {
  it("sets disputed_at at end+30 and release skips it; refuses at end+3h", async () => {
    const r = await completedRide();
    expect(
      await reportProblem(d(at(r.end, 30)), r.passenger, r.bookingId, "Driver took a wrong route"),
    ).toEqual({ ok: true });
    const { data: b } = await db
      .from("bookings")
      .select("disputed_at")
      .eq("id", r.bookingId)
      .single();
    expect(b!.disputed_at).not.toBeNull();
    await runJobs({ db, notifier: new FakeNotifier(db), payments }, at(r.end, 500), [releaseJob]);
    expect(await bal({ booking_id: r.bookingId }, "driver_payable")).toBe(r.seat);
    const q = await listQueue(db, at(r.end, 31));
    expect(q.some((i) => i.kind === "dispute" && i.id === r.bookingId)).toBe(true);
    expect(await reportProblem(d(at(r.end, 31)), r.passenger, r.bookingId, "again")).toEqual({
      ok: false,
      message: expect.any(String),
    });
  });

  it("refuses at end+3h with the window message, and for someone else's booking", async () => {
    const r = await completedRide();
    expect(
      await reportProblem(d(at(r.end, 180)), r.passenger, r.bookingId, "Late problem"),
    ).toEqual({ ok: false, message: "The problem window has closed — use Report instead." });
    const other = await makeUser();
    expect((await reportProblem(d(at(r.end, 10)), other, r.bookingId, "x")).ok).toBe(false);
  });

  it("refund_all before release refunds seat and fee, and nothing is released after", async () => {
    const r = await completedRide();
    await reportProblem(d(at(r.end, 30)), r.passenger, r.bookingId, "Unsafe driving");
    const admin = await makeUser({ admin: true });
    expect((await resolveDispute(deps(at(r.end, 40)), admin, r.bookingId, "refund_all")).ok).toBe(true);
    expect(await bal({ payment_id: r.paymentId }, "refund_payable")).toBe(r.seat + r.fee);
    expect(await bal({ booking_id: r.bookingId }, "driver_payable")).toBe(0);
    expect(await bal({ booking_id: r.bookingId }, "platform_fees")).toBe(0);
    await runJobs({ db, notifier: new FakeNotifier(db), payments }, at(r.end, 500), [releaseJob]);
    expect(await bal({ driver_id: r.driver }, "driver_available")).toBe(0);
    expect(await ledgerBalanced(r.paymentId)).toBe(true);
    const again = await resolveDispute(deps(at(r.end, 50)), admin, r.bookingId, "refund_all");
    expect(again.ok).toBe(false);
    expect(await bal({ payment_id: r.paymentId }, "refund_payable")).toBe(r.seat + r.fee);
    const { data: audit } = await db
      .from("admin_audit_log")
      .select("action")
      .eq("target_id", r.bookingId);
    expect(audit!.map((a) => a.action)).toContain("dispute_resolved");
  });

  it("refund_seat after release debits driver_available by the seat", async () => {
    const r = await completedRide();
    await runJobs({ db, notifier: new FakeNotifier(db), payments }, at(r.end, 120), [releaseJob]);
    expect(await bal({ driver_id: r.driver }, "driver_available")).toBe(r.seat);
    await db.from("bookings").update({ disputed_at: iso(at(r.end, 121)) }).eq("id", r.bookingId);
    const admin = await makeUser({ admin: true });
    expect((await resolveDispute(deps(at(r.end, 130)), admin, r.bookingId, "refund_seat")).ok).toBe(true);
    expect(await bal({ driver_id: r.driver }, "driver_available")).toBe(0);
    expect(await bal({ payment_id: r.paymentId }, "refund_payable")).toBe(r.seat);
    expect(await ledgerBalanced(r.paymentId)).toBe(true);
  });

  it("release outcome only clears the dispute; a non-admin cannot resolve", async () => {
    const r = await completedRide();
    await reportProblem(d(at(r.end, 30)), r.passenger, r.bookingId, "Meh");
    const nobody = await makeUser();
    expect((await resolveDispute(deps(at(r.end, 40)), nobody, r.bookingId, "refund_all")).ok).toBe(false);
    const admin = await makeUser({ admin: true });
    expect((await resolveDispute(deps(at(r.end, 40)), admin, r.bookingId, "release")).ok).toBe(true);
    expect(await bal({ payment_id: r.paymentId }, "refund_payable")).toBe(0);
    await runJobs({ db, notifier: new FakeNotifier(db), payments }, at(r.end, 500), [releaseJob]);
    expect(await bal({ driver_id: r.driver }, "driver_available")).toBe(r.seat);
  });

  it("reportProblem is refused once the booking is released", async () => {
    const r = await completedRide();
    await runJobs({ db, notifier: new FakeNotifier(db), payments }, at(r.end, 120), [releaseJob]);
    const out = await reportProblem(d(at(r.end, 121)), r.passenger, r.bookingId, "x");
    expect(out).toEqual({ ok: false, message: "The problem window has closed — use Report instead." });
  });
});

describe("admin moderation", () => {
  it("pause sets status and audits; non-admins and self-actions are refused", async () => {
    const admin = await makeUser({ admin: true });
    const user = await makeUser();
    expect(await setUserStatus(deps(NOW), user, admin, "pause", "nope")).toEqual({ ok: false });
    expect(await setUserStatus(deps(NOW), admin, admin, "pause", "self")).toEqual({ ok: false });
    expect(await setUserStatus(deps(NOW), admin, user, "pause", "Repeated complaints")).toEqual({ ok: true });
    const { data: p } = await db.from("profiles").select("status").eq("id", user).single();
    expect(p!.status).toBe("paused");
    expect(accountBlockMessage(p!.status)).not.toBeNull();
    const { data: audit } = await db.from("admin_audit_log").select("action").eq("target_id", user);
    expect(audit!.length).toBe(1);
    expect(await setUserStatus(deps(NOW), admin, user, "reactivate", "Resolved")).toEqual({ ok: true });
    const { data: p2 } = await db.from("profiles").select("status").eq("id", user).single();
    expect(p2!.status).toBe("active");
  });

  it("warn notifies the user", async () => {
    const admin = await makeUser({ admin: true });
    const user = await makeUser();
    expect(await setUserStatus(deps(NOW), admin, user, "warn", "Keep chat in the app")).toEqual({ ok: true });
    const { data } = await db.from("notifications").select("kind, body").eq("user_id", user);
    expect(data!.find((n) => n.kind === "warning")!.body).toContain("Keep chat in the app");
  });

  it("remove stops the driver's future trips with refunds, notifies passengers and keeps the name", async () => {
    const admin = await makeUser({ admin: true });
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver);
    const { data: insts } = await db.from("trip_instances").select("id").eq("trip_id", tripId);
    const passenger = await makeUser();
    const req = { instanceId: insts![0].id, pickupPosition: 0, dropoffPosition: 2, period: "day" as const };
    const q = await quoteBooking({ db, now: () => NOW }, passenger, req);
    if (!q.ok) throw new Error(q.message);
    const s = await startBooking({ db, payments, now: () => NOW }, passenger, { ...req, expectedTotalKobo: q.quote.totalKobo });
    if (!s.ok) throw new Error(s.message);
    const reference = (s as { reference: string }).reference;
    await db.from("fake_payment_charges").insert({ reference, status: "success", amount_kobo: q.quote.totalKobo });
    await confirmPayment({ db, payments, notifier: new FakeNotifier(db), now: () => NOW }, reference);
    expect(await setUserStatus(deps(NOW), admin, driver, "remove", "Fake documents")).toEqual({ ok: true });
    const { data: prof } = await db.from("profiles").select("status, first_name").eq("id", driver).single();
    expect(prof).toMatchObject({ status: "removed", first_name: "Bisi" });
    const { data: i } = await db.from("trip_instances").select("status, cancel_reason").eq("id", insts![0].id).single();
    expect(i).toMatchObject({ status: "cancelled", cancel_reason: "driver_removed" });
    const { data: n } = await db.from("notifications").select("kind").eq("user_id", passenger);
    expect(n!.map((x) => x.kind)).toContain("trip_cancelled");
  });

  it("queue lists alerts first", async () => {
    const user = await makeUser();
    await db.from("emergency_alerts").insert({ user_id: user, status: "open" });
    const q = await listQueue(db, NOW);
    expect(q[0].kind).toBe("alert");
  });
});

describe("admin fix round 1", () => {
  it("a paused admin has no admin powers; admins cannot be paused or removed here", async () => {
    const admin = await makeUser({ admin: true });
    const other = await makeUser({ admin: true });
    const r = await completedRide();
    await reportProblem(d(at(r.end, 30)), r.passenger, r.bookingId, "Problem");
    expect(await setUserStatus(deps(NOW), admin, other, "pause", "x")).toEqual({
      ok: false,
      message: "Admins can't be changed here.",
    });
    expect(await setUserStatus(deps(NOW), admin, other, "remove", "x")).toMatchObject({ ok: false });
    await db.from("profiles").update({ status: "paused" }).eq("id", admin);
    await expect(assertAdmin(db as never, admin)).rejects.toBeInstanceOf(NotAdminError);
    expect((await resolveDispute(deps(at(r.end, 40)), admin, r.bookingId, "refund_all")).ok).toBe(false);
    expect(await setUserStatus(deps(NOW), admin, r.passenger, "pause", "x")).toEqual({ ok: false });
    const { data: p } = await db.from("profiles").select("status").eq("id", r.passenger).single();
    expect(p!.status).toBe("active");
  });

  it("remove leaves is_admin false", async () => {
    const admin = await makeUser({ admin: true });
    const user = await makeUser();
    expect(await setUserStatus(deps(NOW), admin, user, "remove", "bad")).toEqual({ ok: true });
    const { data } = await db.from("profiles").select("status, is_admin").eq("id", user).single();
    expect(data).toEqual({ status: "removed", is_admin: false });
  });

  it("set_user_status is atomic: a failing audit insert rolls the status change back", async () => {
    const admin = await makeUser({ admin: true });
    const user = await makeUser();
    const { error } = await db.rpc("set_user_status", {
      p_admin: admin,
      p_user: user,
      p_action: "pause",
      p_note: "x",
      p_now: null as unknown as string,
    });
    expect(error).not.toBeNull();
    const { data: p } = await db.from("profiles").select("status").eq("id", user).single();
    expect(p!.status).toBe("active");
    const { data: audit } = await db.from("admin_audit_log").select("id").eq("target_id", user);
    expect(audit).toEqual([]);
  });

  it("lists the passengers a driver can still rate, and drops rated or expired ones", async () => {
    const r = await completedRide();
    const { data: inst } = await db.from("trip_instances").select("trip_id").eq("id", r.instId).single();
    const tripId = inst!.trip_id;
    const list = await listRateablePassengers(db, r.driver, tripId, at(r.end, 10));
    expect(list.map((x) => x.bookingId)).toEqual([r.bookingId]);
    expect(await listRateablePassengers(db, r.passenger, tripId, at(r.end, 10))).toEqual([]);
    expect(await listRateablePassengers(db, r.driver, tripId, at(r.end, 8 * 24 * 60))).toEqual([]);
    await rateBooking(d(at(r.end, 10)), r.driver, r.bookingId, { stars: 5, tags: ["Polite"] });
    expect(await listRateablePassengers(db, r.driver, tripId, at(r.end, 11))).toEqual([]);
  });
});
