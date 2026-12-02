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
import { updateLocation } from "@/features/tripday/location";
import { boardPassenger } from "@/features/tripday/boarding";
import { sendQuickMessage } from "@/features/tripday/quick-messages";
import { remindersJob } from "@/features/jobs/reminders";
import { JOBS } from "@/features/jobs/run";
import {
  openConversation,
  sendMessage,
  openDriverConversation,
} from "@/features/chat/chat";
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
  const tripId = await post(driver);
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
const outbox = async (channel: "push" | "sms", like: string) =>
  (
    await db
      .from("fake_outbox")
      .select("id")
      .eq("channel", channel)
      .ilike("body", like)
  ).data!.length;

describe("start trip", () => {
  it("31 min before is too early; 30 min before starts and notifies each confirmed passenger", async () => {
    const { driver, inst, dep, passengers } = await setup(2);
    const early = await startTrip(deps(at(dep, -31)), driver, inst.id);
    expect(early).toEqual({
      ok: false,
      message: "You can start this trip from 06:15.",
    });
    const r = await startTrip(deps(at(dep, -30)), driver, inst.id);
    expect(r).toEqual({ ok: true });
    const { data: i } = await db
      .from("trip_instances")
      .select("status, started_at")
      .eq("id", inst.id)
      .single();
    expect(i!.status).toBe("in_progress");
    expect(new Date(i!.started_at!).getTime()).toBe(at(dep, -30).getTime());
    for (const p of passengers) {
      const { data: n } = await db
        .from("notifications")
        .select("kind, body, url")
        .eq("user_id", p.id)
        .eq("kind", "trip_started");
      expect(n).toHaveLength(1);
      expect(n![0].body).toBe("Bisi L. is on the way");
      expect(n![0].url).toBe(`/rides/${p.bookingId}`);
    }
  });
  it("a second start, a stranger, and a start after the no-show window are refused", async () => {
    const { driver, inst, dep } = await setup();
    const other = await makeUser({ driver: true });
    const cant = { ok: false, message: "This trip can't be started." };
    expect(await startTrip(deps(at(dep, 0)), other, inst.id)).toEqual(cant);
    expect(await startTrip(deps(at(dep, 61)), driver, inst.id)).toEqual(cant);
    expect(await startTrip(deps(at(dep, 60)), driver, inst.id)).toEqual({
      ok: true,
    });
    expect(await startTrip(deps(at(dep, 61)), driver, inst.id)).toEqual(cant);
  });
});

describe("live location", () => {
  it("upserts one row; a second call within 10 s changes nothing; later one does", async () => {
    const { driver, inst, dep } = await setup();
    await startTrip(deps(at(dep, -30)), driver, inst.id);
    const p = { lat: 6.5, lng: 3.38, accuracyM: 12 };
    expect(await updateLocation(deps(at(dep, 0)), driver, inst.id, p)).toEqual({
      ok: true,
    });
    const t1 = new Date(at(dep, 0).getTime() + 5000);
    expect(
      await updateLocation(deps(t1), driver, inst.id, { ...p, lat: 6.6 }),
    ).toEqual({ ok: true });
    let { data } = await db
      .from("instance_locations")
      .select("lat, recorded_at")
      .eq("instance_id", inst.id);
    expect(data).toHaveLength(1);
    expect(data![0].lat).toBe(6.5);
    expect(new Date(data![0].recorded_at).getTime()).toBe(at(dep, 0).getTime());
    await updateLocation(
      deps(new Date(at(dep, 0).getTime() + 10_000)),
      driver,
      inst.id,
      { ...p, lat: 6.7 },
    );
    ({ data } = await db
      .from("instance_locations")
      .select("lat, recorded_at")
      .eq("instance_id", inst.id));
    expect(data![0].lat).toBe(6.7);
  });
  it("rejects bad coordinates, strangers and an instance that is not in progress", async () => {
    const { driver, inst, dep } = await setup();
    const p = { lat: 6.5, lng: 3.38, accuracyM: 12 };
    expect(
      (await updateLocation(deps(at(dep, 0)), driver, inst.id, p)).ok,
    ).toBe(false);
    await startTrip(deps(at(dep, -30)), driver, inst.id);
    expect(
      (
        await updateLocation(deps(at(dep, 0)), driver, inst.id, {
          ...p,
          lat: 91,
        })
      ).ok,
    ).toBe(false);
    expect(
      (
        await updateLocation(deps(at(dep, 0)), driver, inst.id, {
          ...p,
          lng: -181,
        })
      ).ok,
    ).toBe(false);
    expect(
      (await updateLocation(deps(at(dep, 0)), await makeUser(), inst.id, p)).ok,
    ).toBe(false);
    const { data } = await db
      .from("instance_locations")
      .select("lat")
      .eq("instance_id", inst.id);
    expect(data).toHaveLength(0);
  });
});

describe("boarding codes", () => {
  it("the right code boards the passenger once", async () => {
    const { driver, inst, dep, passengers } = await setup();
    await startTrip(deps(at(dep, -5)), driver, inst.id);
    const r = await boardPassenger(
      deps(at(dep, 0)),
      driver,
      inst.id,
      passengers[0].code,
    );
    expect(r).toEqual({
      ok: true,
      passenger: "Ada O.",
      bookingId: expect.any(String),
    });
    const { data: b } = await db
      .from("bookings")
      .select("status, boarded_at")
      .eq("id", passengers[0].bookingId)
      .single();
    expect(b!.status).toBe("boarded");
    expect(new Date(b!.boarded_at!).getTime()).toBe(at(dep, 0).getTime());
    const again = await boardPassenger(
      deps(at(dep, 1)),
      driver,
      inst.id,
      passengers[0].code,
    );
    expect(again).toEqual({
      ok: false,
      message: "That code doesn't match a passenger on this trip.",
    });
  });
  it("a code from another instance never boards, and 5 wrong tries lock for 10 minutes even for the right code", async () => {
    const a = await setup();
    const b = await setup();
    await startTrip(deps(at(a.dep, -5)), a.driver, a.inst.id);
    const wrong = "That code doesn't match a passenger on this trip.";
    const foreign = await boardPassenger(
      deps(at(a.dep, 0)),
      a.driver,
      a.inst.id,
      b.passengers[0].code === a.passengers[0].code
        ? "0000"
        : b.passengers[0].code,
    );
    expect(foreign).toEqual({ ok: false, message: wrong });
    const bad = a.passengers[0].code === "9999" ? "9998" : "9999";
    for (let k = 1; k < 5; k++)
      expect(
        await boardPassenger(deps(at(a.dep, k)), a.driver, a.inst.id, bad),
      ).toEqual({ ok: false, message: wrong });
    const locked = {
      ok: false,
      message: "Too many wrong codes. Try again in 10 minutes.",
    };
    expect(
      await boardPassenger(
        deps(at(a.dep, 6)),
        a.driver,
        a.inst.id,
        a.passengers[0].code,
      ),
    ).toEqual(locked);
    // 10 minutes after the oldest of the 5 wrong attempts (minute 0) the window has passed
    expect(
      await boardPassenger(
        deps(at(a.dep, 9)),
        a.driver,
        a.inst.id,
        a.passengers[0].code,
      ),
    ).toEqual(locked);
    expect(
      await boardPassenger(
        deps(at(a.dep, 15)),
        a.driver,
        a.inst.id,
        a.passengers[0].code,
      ),
    ).toEqual({ ok: true, passenger: "Ada O.", bookingId: expect.any(String) });
  });
  it("another driver cannot board on this instance, and cancelled bookings do not match", async () => {
    const { driver, inst, dep, passengers } = await setup();
    await startTrip(deps(at(dep, -5)), driver, inst.id);
    const other = await makeUser({ driver: true });
    expect(
      (
        await boardPassenger(
          deps(at(dep, 0)),
          other,
          inst.id,
          passengers[0].code,
        )
      ).ok,
    ).toBe(false);
    await db
      .from("bookings")
      .update({ status: "cancelled_by_passenger" })
      .eq("id", passengers[0].bookingId);
    expect(
      (
        await boardPassenger(
          deps(at(dep, 0)),
          driver,
          inst.id,
          passengers[0].code,
        )
      ).ok,
    ).toBe(false);
  });
});

describe("reminders job", () => {
  it("is in JOBS", () => expect(JOBS).toContain(remindersJob));
  it("at -59 min: one push and one SMS per passenger, rerun sends nothing; at -14 push only", async () => {
    const { driver, dep, passengers } = await setup(2);
    // phone numbers are real-looking for these users
    const run = (now: Date) =>
      remindersJob.run({ db, notifier: new FakeNotifier(db), payments }, now);
    const smsBefore = await outbox("sms", "%Boarding code%");
    const n = await run(at(dep, -59));
    expect(n).toBeGreaterThan(0);
    for (const p of passengers) {
      const { data: notes } = await db
        .from("notifications")
        .select("kind, body")
        .eq("user_id", p.id)
        .eq("kind", "reminder");
      expect(notes).toHaveLength(1);
      expect(notes![0].body).toBe(
        `Your ride with Bisi L. picks you up at Gbagada Phase 2 at 06:45. Boarding code ${p.code}.`,
      );
    }
    expect(await outbox("sms", "%Boarding code%")).toBe(smsBefore + 2);
    const { data: dn } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", driver)
      .eq("kind", "reminder");
    expect(dn).toHaveLength(1);
    expect(await run(at(dep, -58))).toBe(0);
    expect(await outbox("sms", "%Boarding code%")).toBe(smsBefore + 2);
    await run(at(dep, -14));
    for (const p of passengers) {
      const { data: notes } = await db
        .from("notifications")
        .select("kind")
        .eq("user_id", p.id)
        .eq("kind", "reminder");
      expect(notes).toHaveLength(2);
    }
    expect(await outbox("sms", "%Boarding code%")).toBe(smsBefore + 2);
    const { data: dn2 } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", driver)
      .eq("kind", "reminder");
    expect(dn2).toHaveLength(2);
  });
  it("concurrent runs do not double-send, and requested bookings get nothing", async () => {
    const { dep, passengers } = await setup(1);
    const run = (now: Date) =>
      remindersJob.run({ db, notifier: new FakeNotifier(db), payments }, now);
    await Promise.all([
      run(at(dep, -50)),
      run(at(dep, -50)),
      run(at(dep, -50)),
    ]);
    const { data: notes } = await db
      .from("notifications")
      .select("id")
      .eq("user_id", passengers[0].id)
      .eq("kind", "reminder");
    expect(notes).toHaveLength(1);
    await db
      .from("bookings")
      .update({
        status: "requested",
        reminded_60_at: null,
        reminded_15_at: null,
      })
      .eq("id", passengers[0].bookingId);
    await run(at(dep, -40));
    const { data: again } = await db
      .from("notifications")
      .select("id")
      .eq("user_id", passengers[0].id)
      .eq("kind", "reminder");
    expect(again).toHaveLength(1);
  });
});

describe("chat window and quick messages", () => {
  async function chatFor() {
    const s = await setup();
    const r = await openConversation(db, s.passengers[0].id, s.tripId);
    if (!r.ok) throw new Error(r.message);
    return { ...s, conv: r.conversationId };
  }
  it("closed 25 h after the instance ended, open at 23 h", async () => {
    const s = await chatFor();
    const ended = at(s.dep, 60);
    await db
      .from("trip_instances")
      .update({ status: "completed", ended_at: ended.toISOString() })
      .eq("id", s.inst.id);
    await db
      .from("bookings")
      .update({ status: "completed" })
      .eq("id", s.passengers[0].bookingId);
    const open = await sendMessage(
      { db, now: () => new Date(ended.getTime() + 23 * 60 * MIN) },
      s.passengers[0].id,
      s.conv,
      "thanks",
    );
    expect(open.ok).toBe(true);
    const closed = await sendMessage(
      { db, now: () => new Date(ended.getTime() + 25 * 60 * MIN) },
      s.passengers[0].id,
      s.conv,
      "thanks",
    );
    expect(closed).toEqual({ ok: false, message: "This chat has closed." });
  });
  it("the driver opens a chat with a booked passenger; a stranger cannot", async () => {
    const s = await setup();
    const r = await openDriverConversation(
      db,
      s.driver,
      s.passengers[0].bookingId,
    );
    expect(r.ok).toBe(true);
    const again = await openDriverConversation(
      db,
      s.driver,
      s.passengers[0].bookingId,
    );
    expect(again).toEqual(r);
    const stranger = await makeUser({ driver: true });
    expect(
      (await openDriverConversation(db, stranger, s.passengers[0].bookingId))
        .ok,
    ).toBe(false);
  });
  it("quick messages go through sendMessage; others are rejected", async () => {
    const s = await setup();
    const d = { db, now: () => at(s.dep, -10) };
    expect(
      await sendQuickMessage(
        d,
        s.driver,
        s.passengers[0].bookingId,
        "2 minutes away",
      ),
    ).toEqual({ ok: true });
    expect(
      await sendQuickMessage(
        d,
        s.passengers[0].id,
        s.passengers[0].bookingId,
        "On my way",
      ),
    ).toEqual({ ok: true });
    expect(
      await sendQuickMessage(
        d,
        s.passengers[0].id,
        s.passengers[0].bookingId,
        "2 minutes away",
      ),
    ).toEqual({ ok: false });
    expect(
      await sendQuickMessage(d, s.driver, s.passengers[0].bookingId, "hello"),
    ).toEqual({ ok: false });
    const { data: convs } = await db
      .from("conversations")
      .select("id")
      .eq("trip_id", s.tripId);
    const { data } = await db
      .from("messages")
      .select("body")
      .in(
        "conversation_id",
        convs!.map((c) => c.id),
      );
    expect(data!.map((m) => m.body).sort()).toEqual([
      "2 minutes away",
      "On my way",
    ]);
  });
});
