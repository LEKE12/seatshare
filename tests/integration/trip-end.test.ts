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
import { endTrip, answerUnconfirmed } from "@/features/tripday/end";
import { driverNoShowsJob } from "@/features/jobs/driver-no-shows";
import { autoEndJob } from "@/features/jobs/auto-end";
import { unconfirmedJob } from "@/features/jobs/unconfirmed";
import { JOBS } from "@/features/jobs/run";
import { reportProblem } from "@/features/reviews/reports";
import { decideRequest } from "@/features/requests/requests";
import { updateLocation } from "@/features/tripday/location";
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
  for (const id of created.splice(0))
    await deleteUserAndData(db, id, new FakeNotifier(db));
});

async function setup(n = 1) {
  const driver = await makeUser({ driver: true });
  // Departs earlier than every other test file's trips, so the global jobs below never touch their data.
  const tripId = await post(driver, { oneOffDate: "2026-12-02", departureTime: "10:30" });
  const [inst] = await instances(tripId);
  const dep = new Date(inst.departure_at);
  const passengers: Array<{ id: string; bookingId: string; code: string }> = [];
  for (let k = 0; k < n; k++) {
    const p = await makeUser();
    const { bookings } = await pay(p, inst.id);
    passengers.push({
      id: p,
      bookingId: bookings[0].id,
      code: bookings[0].boarding_code!,
    });
  }
  return { driver, tripId, inst, dep, passengers };
}
const at = (dep: Date, minutes: number) =>
  new Date(dep.getTime() + minutes * MIN);


const jobDeps = () => ({ db, notifier: new FakeNotifier(db), payments });

/** Stop 0 (pickup) coordinates; `dLat` degrees north of it (0.0045 is about 500 m). */
async function stopXY(tripId: string, position: number) {
  const { data } = await db.rpc("trip_stops_xy", { p_trip: tripId });
  const s = data!.find((r) => r.stop_position === position)!;
  return { lat: s.lat, lng: s.lng };
}
async function bookingStatus(id: string) {
  const { data } = await db
    .from("bookings")
    .select("status")
    .eq("id", id)
    .single();
  return data!.status;
}
async function refundPayable(bookingId: string) {
  const { data } = await db
    .from("ledger_entries")
    .select("credit_kobo, debit_kobo")
    .eq("booking_id", bookingId)
    .eq("account", "refund_payable");
  return (data ?? []).reduce(
    (a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo),
    0,
  );
}
async function startAndBoard(
  s: Awaited<ReturnType<typeof setup>>,
  which: number[],
) {
  await startTrip(deps(at(s.dep, 0)), s.driver, s.inst.id);
  for (const k of which) {
    const r = await boardPassenger(
      deps(at(s.dep, 1)),
      s.driver,
      s.inst.id,
      s.passengers[k].code,
    );
    expect(r.ok).toBe(true);
  }
}

describe("arrive at a stop", () => {
  it("500 m away is too far; 50 m away is recorded and the first arrival is kept", async () => {
    const s = await setup();
    await startAndBoard(s, []);
    const xy = await stopXY(s.tripId, 0);
    const far = await arriveAtStop(deps(at(s.dep, 2)), s.driver, s.inst.id, 0, {
      lat: xy.lat + 0.0045,
      lng: xy.lng,
    });
    expect(far).toEqual({
      ok: false,
      message: expect.stringMatching(
        /^Move closer to .+ to check in \(within 200 m\)\.$/,
      ),
    });
    const near = { lat: xy.lat + 0.00045, lng: xy.lng };
    expect(
      await arriveAtStop(deps(at(s.dep, 3)), s.driver, s.inst.id, 0, near),
    ).toEqual({ ok: true });
    expect(
      await arriveAtStop(deps(at(s.dep, 4)), s.driver, s.inst.id, 0, near),
    ).toEqual({ ok: true });
    const { data } = await db
      .from("instance_stop_arrivals")
      .select("arrived_at")
      .eq("instance_id", s.inst.id);
    expect(data).toHaveLength(1);
    expect(new Date(data![0].arrived_at).getTime()).toBe(at(s.dep, 3).getTime());
  });
  it("is refused for another driver and before the trip started", async () => {
    const s = await setup();
    const xy = await stopXY(s.tripId, 0);
    const other = await makeUser({ driver: true });
    expect(
      (await arriveAtStop(deps(at(s.dep, 0)), s.driver, s.inst.id, 0, xy)).ok,
    ).toBe(false);
    await startAndBoard(s, []);
    expect(
      (await arriveAtStop(deps(at(s.dep, 0)), other, s.inst.id, 0, xy)).ok,
    ).toBe(false);
  });
});

describe("no-show", () => {
  it("is refused with the time at +4 min and works at +5 min", async () => {
    const s = await setup(2);
    await startAndBoard(s, [1]);
    const xy = await stopXY(s.tripId, 0);
    await arriveAtStop(deps(at(s.dep, 10)), s.driver, s.inst.id, 0, xy);
    const early = await markNoShow(
      deps(at(s.dep, 14)),
      s.driver,
      s.passengers[0].bookingId,
    );
    expect(early).toEqual({
      ok: false,
      message: "You can mark a no-show from 10:45.",
    });
    expect(await bookingStatus(s.passengers[0].bookingId)).toBe("confirmed");
    expect(
      await markNoShow(deps(at(s.dep, 15)), s.driver, s.passengers[0].bookingId),
    ).toEqual({ ok: true });
    expect(await bookingStatus(s.passengers[0].bookingId)).toBe("no_show");
    // A boarded passenger cannot be marked.
    expect(
      (await markNoShow(deps(at(s.dep, 20)), s.driver, s.passengers[1].bookingId)).ok,
    ).toBe(false);
  });
  it("needs a check-in at the pickup and the booking's own driver", async () => {
    const s = await setup();
    await startAndBoard(s, []);
    const other = await makeUser({ driver: true });
    expect(
      (await markNoShow(deps(at(s.dep, 30)), s.driver, s.passengers[0].bookingId)).ok,
    ).toBe(false);
    const xy = await stopXY(s.tripId, 0);
    await arriveAtStop(deps(at(s.dep, 10)), s.driver, s.inst.id, 0, xy);
    expect(
      (await markNoShow(deps(at(s.dep, 30)), other, s.passengers[0].bookingId)).ok,
    ).toBe(false);
    expect(await bookingStatus(s.passengers[0].bookingId)).toBe("confirmed");
  });
});

describe("drop-off and ending the trip", () => {
  it("drop-off completes the booking; dropping the last passenger ends the trip", async () => {
    const s = await setup(2);
    await startAndBoard(s, [0, 1]);
    const other = await makeUser({ driver: true });
    expect(
      (await dropOff(deps(at(s.dep, 20)), other, s.passengers[0].bookingId)).ok,
    ).toBe(false);
    expect(
      await dropOff(deps(at(s.dep, 20)), s.driver, s.passengers[0].bookingId),
    ).toMatchObject({ ok: true, ended: false });
    expect(await bookingStatus(s.passengers[0].bookingId)).toBe("completed");
    const mid = await instances(s.tripId);
    expect(mid[0].status).toBe("in_progress");
    await dropOff(deps(at(s.dep, 25)), s.driver, s.passengers[1].bookingId);
    const end = await instances(s.tripId);
    expect(end[0].status).toBe("completed");
    const { data: i } = await db
      .from("trip_instances")
      .select("ended_at")
      .eq("id", s.inst.id)
      .single();
    expect(new Date(i!.ended_at!).getTime()).toBe(at(s.dep, 25).getTime());
    const { data: n } = await db
      .from("notifications")
      .select("user_id")
      .eq("kind", "rate_trip")
      .in("user_id", [s.driver, s.passengers[0].id, s.passengers[1].id]);
    expect(n!.map((x) => x.user_id).sort()).toEqual(
      [s.driver, s.passengers[0].id, s.passengers[1].id].sort(),
    );
  });
  it("endTrip with one boarded and one never boarded", async () => {
    const s = await setup(2);
    await startAndBoard(s, [0]);
    const other = await makeUser({ driver: true });
    expect((await endTrip(deps(at(s.dep, 40)), other, s.inst.id)).ok).toBe(false);
    const r = await endTrip(deps(at(s.dep, 40)), s.driver, s.inst.id);
    expect(r).toEqual({ ok: true, completed: 1, notBoarded: 1 });
    expect(await bookingStatus(s.passengers[0].bookingId)).toBe("completed");
    expect(await bookingStatus(s.passengers[1].bookingId)).toBe("not_boarded");
    for (const id of [s.passengers[0].id, s.driver]) {
      const { data } = await db
        .from("notifications")
        .select("kind")
        .eq("user_id", id)
        .eq("kind", "rate_trip");
      expect(data).toHaveLength(1);
    }
    const { data: none } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", s.passengers[1].id)
      .eq("kind", "rate_trip");
    expect(none).toHaveLength(0);
    // Ending twice is refused.
    expect((await endTrip(deps(at(s.dep, 41)), s.driver, s.inst.id)).ok).toBe(false);
  });
  it("an unanswered request does not stay requested on a completed instance", async () => {
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver, { bookingMode: "approve" });
    const [inst] = await instances(tripId);
    const dep = new Date(inst.departure_at);
    const p = await makeUser();
    const { bookings } = await pay(p, inst.id, "day", at(dep, -120));
    expect(bookings[0].status).toBe("requested");
    await startTrip(deps(at(dep, 0)), driver, inst.id);
    const r = await endTrip(deps(at(dep, 30)), driver, inst.id);
    expect(r.ok).toBe(true);
    expect(await bookingStatus(bookings[0].id)).toBe("expired");
    expect(await refundPayable(bookings[0].id)).toBeGreaterThan(0);
  });
});

describe("unconfirmed rides", () => {
  async function notBoarded() {
    const s = await setup(2);
    await startAndBoard(s, [0]);
    await endTrip(deps(at(s.dep, 40)), s.driver, s.inst.id);
    return s;
  }
  it("No refunds seat + fee to refund_payable; Yes completes", async () => {
    const s = await notBoarded();
    const nb = s.passengers[1];
    const { data: b } = await db
      .from("bookings")
      .select("seat_price_kobo, booking_fee_kobo")
      .eq("id", nb.bookingId)
      .single();
    const other = s.passengers[0];
    expect(
      (await answerUnconfirmed(deps(at(s.dep, 50)), other.id, nb.bookingId, false)).ok,
    ).toBe(false);
    expect(
      await answerUnconfirmed(deps(at(s.dep, 50)), nb.id, nb.bookingId, false),
    ).toEqual({ ok: true });
    expect(await bookingStatus(nb.bookingId)).toBe("refund_due");
    expect(await refundPayable(nb.bookingId)).toBe(
      Number(b!.seat_price_kobo) + Number(b!.booking_fee_kobo),
    );
    expect(
      (await answerUnconfirmed(deps(at(s.dep, 51)), nb.id, nb.bookingId, false)).ok,
    ).toBe(false);
    expect(await refundPayable(nb.bookingId)).toBe(
      Number(b!.seat_price_kobo) + Number(b!.booking_fee_kobo),
    );
  });
  it("Yes completes the booking", async () => {
    const s = await notBoarded();
    const nb = s.passengers[1];
    expect(
      await answerUnconfirmed(deps(at(s.dep, 50)), nb.id, nb.bookingId, true),
    ).toEqual({ ok: true });
    expect(await bookingStatus(nb.bookingId)).toBe("completed");
    expect(await refundPayable(nb.bookingId)).toBe(0);
  });
  it("unconfirmedJob completes it after 24 h, once", async () => {
    const s = await notBoarded();
    const ended = at(s.dep, 40);
    const early = new Date(ended.getTime() + 24 * 60 * MIN - 1000);
    expect(await unconfirmedJob.run(jobDeps(), early)).toBe(0);
    const late = new Date(ended.getTime() + 24 * 60 * MIN);
    const n = await unconfirmedJob.run(jobDeps(), late);
    expect(n).toBeGreaterThanOrEqual(1);
    expect(await bookingStatus(s.passengers[1].bookingId)).toBe("completed");
    expect(await unconfirmedJob.run(jobDeps(), late)).toBe(0);
  });
});

describe("jobs", () => {
  it("driverNoShowsJob cancels at departure + 61 min with strike and fee, full refund; again -> 0", async () => {
    const s = await setup(1);
    const { data: b } = await db
      .from("bookings")
      .select("seat_price_kobo, booking_fee_kobo")
      .eq("id", s.passengers[0].bookingId)
      .single();
    expect(await driverNoShowsJob.run(jobDeps(), at(s.dep, 59))).toBe(0);
    const now = at(s.dep, 61);
    expect(await driverNoShowsJob.run(jobDeps(), now)).toBeGreaterThanOrEqual(1);
    const [i] = await instances(s.tripId);
    expect(i.status).toBe("cancelled");
    const { data: inst } = await db
      .from("trip_instances")
      .select("cancel_reason")
      .eq("id", s.inst.id)
      .single();
    expect(inst!.cancel_reason).toBe("driver_no_show");
    expect(await bookingStatus(s.passengers[0].bookingId)).toBe("cancelled_by_driver");
    expect(await refundPayable(s.passengers[0].bookingId)).toBe(
      Number(b!.seat_price_kobo) + Number(b!.booking_fee_kobo),
    );
    const { data: strikes } = await db
      .from("driver_strikes")
      .select("tier")
      .eq("driver_id", s.driver);
    expect(strikes).toEqual([{ tier: "strike_and_fee" }]);
    const { data: n } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", s.passengers[0].id)
      .eq("kind", "trip_cancelled");
    expect(n).toHaveLength(1);
    expect(await driverNoShowsJob.run(jobDeps(), now)).toBe(0);
  });
  it("driverNoShowsJob leaves a started trip alone", async () => {
    const s = await setup(1);
    await startAndBoard(s, []);
    await driverNoShowsJob.run(jobDeps(), at(s.dep, 90));
    expect((await instances(s.tripId))[0].status).toBe("in_progress");
  });
  it("autoEndJob ends a forgotten trip after the last stop + 120 min; again -> 0", async () => {
    const s = await setup(2);
    await startAndBoard(s, [0]);
    const { data: stops } = await db
      .from("trip_stops")
      .select("minutes_from_start")
      .eq("trip_id", s.tripId);
    const last = Math.max(...stops!.map((x) => x.minutes_from_start));
    expect(await autoEndJob.run(jobDeps(), at(s.dep, last + 119))).toBe(0);
    const now = at(s.dep, last + 120);
    expect(await autoEndJob.run(jobDeps(), now)).toBeGreaterThanOrEqual(1);
    expect((await instances(s.tripId))[0].status).toBe("completed");
    expect(await bookingStatus(s.passengers[0].bookingId)).toBe("completed");
    expect(await bookingStatus(s.passengers[1].bookingId)).toBe("not_boarded");
    expect(await autoEndJob.run(jobDeps(), now)).toBe(0);
  });
  it("registers the three jobs", () => {
    const names = JOBS.map((j) => j.name);
    expect(names).toEqual(
      expect.arrayContaining(["driver-no-shows", "auto-end", "unconfirmed"]),
    );
  });
});

describe("final review fixes", () => {
  async function ledgerBalanced(bookingId: string) {
    const { data: rows } = await db
      .from("ledger_entries")
      .select("txn_id")
      .eq("booking_id", bookingId);
    const txns = [...new Set((rows ?? []).map((r) => r.txn_id))];
    const { data: all } = await db
      .from("ledger_entries")
      .select("debit_kobo, credit_kobo")
      .in("txn_id", txns);
    return (all ?? []).reduce(
      (a, r) => a + Number(r.debit_kobo) - Number(r.credit_kobo),
      0,
    );
  }

  it("FI2: the no-show job refunds a paused driver's passengers without a strike or fee", async () => {
    const s = await setup(1);
    const { data: b } = await db
      .from("bookings")
      .select("seat_price_kobo, booking_fee_kobo")
      .eq("id", s.passengers[0].bookingId)
      .single();
    await db.from("profiles").update({ status: "paused" }).eq("id", s.driver);
    expect(await driverNoShowsJob.run(jobDeps(), at(s.dep, 61))).toBeGreaterThanOrEqual(1);
    expect((await instances(s.tripId))[0].status).toBe("cancelled");
    expect(await bookingStatus(s.passengers[0].bookingId)).toBe("cancelled_by_driver");
    expect(await refundPayable(s.passengers[0].bookingId)).toBe(
      Number(b!.seat_price_kobo) + Number(b!.booking_fee_kobo),
    );
    const { data: strikes } = await db
      .from("driver_strikes")
      .select("tier")
      .eq("driver_id", s.driver);
    expect(strikes).toEqual([]);
    const { data: av } = await db
      .from("ledger_entries")
      .select("id")
      .eq("driver_id", s.driver)
      .eq("account", "driver_available");
    expect(av).toEqual([]);
  });

  it("FI2: a paused driver can still check in, drop off and end an in-progress trip", async () => {
    const s = await setup(2);
    await startAndBoard(s, [0, 1]);
    await db.from("profiles").update({ status: "paused" }).eq("id", s.driver);
    const xy = await stopXY(s.tripId, 0);
    expect(await arriveAtStop(deps(at(s.dep, 5)), s.driver, s.inst.id, 0, xy)).toEqual({ ok: true });
    expect(
      await dropOff(deps(at(s.dep, 20)), s.driver, s.passengers[0].bookingId),
    ).toMatchObject({ ok: true, ended: false });
    expect(await endTrip(deps(at(s.dep, 30)), s.driver, s.inst.id)).toEqual({
      ok: true,
      completed: 2,
      notBoarded: 0,
    });
    expect((await instances(s.tripId))[0].status).toBe("completed");
  });

  it("Minor 2: a passenger marked no-show can report a problem", async () => {
    const s = await setup(2);
    await startAndBoard(s, [1]);
    const xy = await stopXY(s.tripId, 0);
    await arriveAtStop(deps(at(s.dep, 10)), s.driver, s.inst.id, 0, xy);
    expect(
      await markNoShow(deps(at(s.dep, 15)), s.driver, s.passengers[0].bookingId),
    ).toEqual({ ok: true });
    await endTrip(deps(at(s.dep, 30)), s.driver, s.inst.id);
    const r = await reportProblem(
      deps(at(s.dep, 40)),
      s.passengers[0].id,
      s.passengers[0].bookingId,
      "I was at the stop, the driver never came",
    );
    expect(r).toEqual({ ok: true });
    const { data: bk } = await db
      .from("bookings")
      .select("disputed_at")
      .eq("id", s.passengers[0].bookingId)
      .single();
    expect(bk!.disputed_at).not.toBeNull();
  });

  it("Minor 3: a request stays answerable after the driver starts early", async () => {
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver, { bookingMode: "approve" });
    const [inst] = await instances(tripId);
    const dep = new Date(inst.departure_at);
    const p = await makeUser();
    const { bookings, paymentId } = await pay(p, inst.id, "day", at(dep, -40));
    expect(bookings[0].status).toBe("requested");
    expect((await startTrip(deps(at(dep, -30)), driver, inst.id)).ok).toBe(true);
    expect(
      await decideRequest(deps(at(dep, -20)), driver, paymentId, true),
    ).toEqual({ ok: true, count: 1 });
    expect(await bookingStatus(bookings[0].id)).toBe("confirmed");
  });

  it("Minor 7: the last driver position is deleted when the trip ends", async () => {
    const s = await setup(1);
    await startAndBoard(s, [0]);
    const xy = await stopXY(s.tripId, 0);
    expect(
      await updateLocation({ db, now: () => at(s.dep, 5) }, s.driver, s.inst.id, { ...xy, accuracyM: 10 }),
    ).toEqual({ ok: true });
    const { data: before } = await db
      .from("instance_locations")
      .select("instance_id")
      .eq("instance_id", s.inst.id);
    expect(before).toHaveLength(1);
    await endTrip(deps(at(s.dep, 30)), s.driver, s.inst.id);
    const { data: after } = await db
      .from("instance_locations")
      .select("instance_id")
      .eq("instance_id", s.inst.id);
    expect(after).toEqual([]);
  });

  it("Task 8 M1: release_booking refuses before the release time even when called directly", async () => {
    const s = await setup(1);
    await startAndBoard(s, [0]);
    await endTrip(deps(at(s.dep, 30)), s.driver, s.inst.id);
    const early = await db.rpc("release_booking", {
      p_booking: s.passengers[0].bookingId,
      p_now: at(s.dep, 31).toISOString(),
    });
    expect(early.error).toBeNull();
    expect(Number(early.data)).toBe(0);
    const late = await db.rpc("release_booking", {
      p_booking: s.passengers[0].bookingId,
      p_now: at(s.dep, 150).toISOString(),
    });
    expect(Number(late.data)).toBeGreaterThan(0);
    expect(await ledgerBalanced(s.passengers[0].bookingId)).toBe(0);
  });
});
