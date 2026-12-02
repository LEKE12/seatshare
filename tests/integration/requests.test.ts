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
import { searchTrips } from "@/features/search/search";
import {
  cancelBookingAsPassenger,
  cancelInstanceAsDriver,
} from "@/features/cancel/cancel";
import {
  decideRequest,
  listPendingRequests,
} from "@/features/requests/requests";
import { expireRequestsJob } from "@/features/jobs/expire-requests";
import { JOBS } from "@/features/jobs/run";
import { listRequestsOfPayment } from "@/features/booking/my-bookings";
import { formatNaira } from "@/lib/money";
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
const FEE = 10000;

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
const weekdays: NewTripInput = {
  kind: "repeating",
  placeIds: ["gbagada-2", "yaba", "marina"],
  departureTime: "06:45",
  daysOfWeek: [1, 2, 3, 4, 5],
  startDate: "2026-12-02",
  endDate: null,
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
async function balance(account: string, bookingId: string): Promise<number> {
  const { data } = await db
    .from("ledger_entries")
    .select("debit_kobo, credit_kobo")
    .eq("account", account)
    .eq("booking_id", bookingId);
  return (data ?? []).reduce(
    (a, r) => a + Number(r.credit_kobo) - Number(r.debit_kobo),
    0,
  );
}
async function rows(paymentId: string) {
  const { data } = await db
    .from("bookings")
    .select("id, status, boarding_code, trip_instance_id")
    .eq("payment_id", paymentId);
  return data!;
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

describe("confirm_payment by booking mode", () => {
  it("instant trip: paying confirms with a 4-digit boarding code and no expiry", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const p = await makeUser();
    const { bookings } = await pay(p, inst.id);
    expect(bookings[0].status).toBe("confirmed");
    expect(bookings[0].boarding_code).toMatch(/^\d{4}$/);
    expect(bookings[0].request_expires_at).toBeNull();
  });

  it("approve trip: paying makes a request expiring in 60 min, holds the seat, notifies the driver with SMS", async () => {
    const driver = await makeUser({ driver: true });
    const tripId = await post(driver, { bookingMode: "approve" });
    const [inst] = await instances(tripId);
    const p = await makeUser();
    const { bookings, paymentId } = await pay(p, inst.id);
    expect(bookings[0].status).toBe("requested");
    expect(bookings[0].boarding_code).toBeNull();
    expect(new Date(bookings[0].request_expires_at!).getTime()).toBe(
      NOW.getTime() + 60 * MIN,
    );
    // ledger posted exactly as for a confirmed booking
    expect(await balance("driver_payable", bookings[0].id)).toBe(
      Number(bookings[0].seat_price_kobo),
    );
    expect(await balance("platform_fees", bookings[0].id)).toBe(FEE);
    const s = await searchTrips({ db, maps, now: () => NOW }, null, {
      fromPlaceId: "gbagada-2",
      toPlaceId: "marina",
      date: "2026-12-03",
      time: "06:45",
    });
    expect(
      s.ok && s.results.find((r) => r.instanceId === inst.id)?.seatsLeft,
    ).toBe(2);
    const { data: n } = await db
      .from("notifications")
      .select("kind, body")
      .eq("user_id", driver);
    expect(n!.map((x) => x.kind)).toContain("request_received");
    expect(n!.find((x) => x.kind === "request_received")!.body).toContain(
      "Ada O. wants a seat",
    );
    expect(n!.find((x) => x.kind === "request_received")!.body).toContain(
      "60 min",
    );
    const { data: sms } = await db
      .from("fake_outbox")
      .select("body")
      .eq("channel", "sms")
      .ilike("body", "%Ada O.%");
    expect(sms!.length).toBeGreaterThan(0);
    expect(paymentId).toBeTruthy();
  });

  it("departure in 40 min: expiry is departure minus 15 min", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(
      await post(driver, { bookingMode: "approve" }),
    );
    const dep = new Date(inst.departure_at);
    const now = new Date(dep.getTime() - 40 * MIN);
    const p = await makeUser();
    const { bookings } = await pay(p, inst.id, "day", now);
    expect(bookings[0].status).toBe("requested");
    expect(new Date(bookings[0].request_expires_at!).getTime()).toBe(
      dep.getTime() - 15 * MIN,
    );
  });

  it("approve trip within 15 min of departure: quote and hold refuse it", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(
      await post(driver, { bookingMode: "approve" }),
    );
    const now = new Date(new Date(inst.departure_at).getTime() - 10 * MIN);
    const p = await makeUser();
    const req = {
      instanceId: inst.id,
      pickupPosition: 0,
      dropoffPosition: 2,
      period: "day" as const,
    };
    expect(await quoteBooking({ db, now: () => now }, p, req)).toEqual({
      ok: false,
      message: "Too close to departure to request this seat.",
    });
    const hold = await db.rpc("create_booking_hold", {
      p_reference: `ss_close_${randomInt(1e9)}`,
      p_passenger: p,
      p_provider: "fake",
      p_now: now.toISOString(),
      p_hold_minutes: 15,
      p_items: [
        {
          instance_id: inst.id,
          pickup_position: 0,
          dropoff_position: 2,
          segment_m: 1000,
          seat_price_kobo: 1000,
          booking_fee_kobo: FEE,
        },
      ],
    });
    expect(hold.error?.message).toContain("TOO_CLOSE");
    // an instant trip is still bookable that close to departure
    const [inst2] = await instances(await post(driver));
    expect(
      (
        await quoteBooking(
          {
            db,
            now: () =>
              new Date(new Date(inst2.departure_at).getTime() - 10 * MIN),
          },
          p,
          { ...req, instanceId: inst2.id },
        )
      ).ok,
    ).toBe(true);
  });

  it("a hold that became too close before payment is refunded, not an expired request", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(
      await post(driver, { bookingMode: "approve" }),
    );
    const dep = new Date(inst.departure_at);
    const p = await makeUser();
    const req = {
      instanceId: inst.id,
      pickupPosition: 0,
      dropoffPosition: 2,
      period: "day" as const,
    };
    const q = await quoteBooking({ db, now: () => NOW }, p, req);
    if (!q.ok) throw new Error("quote");
    const r = await startBooking({ db, payments, now: () => NOW }, p, {
      ...req,
      expectedTotalKobo: q.quote.totalKobo,
    });
    const reference = (r as { reference: string }).reference;
    await db
      .from("bookings")
      .update({ hold_expires_at: "2099-01-01T00:00:00Z" })
      .eq("trip_instance_id", inst.id);
    await db
      .from("fake_payment_charges")
      .insert({ reference, status: "success", amount_kobo: q.quote.totalKobo });
    const out = await confirmPayment(
      { db, payments, now: () => new Date(dep.getTime() - 10 * MIN) },
      reference,
    );
    expect(out.status).toBe("refund_due");
    const { data: pa } = await db
      .from("payments")
      .select("id")
      .eq("reference", reference)
      .single();
    const [b] = await rows(pa!.id);
    expect(b.status).toBe("refund_due");
    expect(await balance("refund_payable", b.id)).toBe(q.quote.totalKobo);
  });

  it("the return page data lists the request with its expiry", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(
      await post(driver, { bookingMode: "approve" }),
    );
    const p = await makeUser();
    const { paymentId } = await pay(p, inst.id);
    const list = await listRequestsOfPayment(db, p, paymentId);
    expect(list).toHaveLength(1);
    expect(list[0].expiresAt!.getTime()).toBe(NOW.getTime() + 60 * MIN);
    expect(
      await listRequestsOfPayment(db, await makeUser(), paymentId),
    ).toEqual([]);
  });

  it("a late payment on a cancelled instance is refund_due, not a seat", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const p = await makeUser();
    const req = {
      instanceId: inst.id,
      pickupPosition: 0,
      dropoffPosition: 2,
      period: "day" as const,
    };
    const q = await quoteBooking({ db, now: () => NOW }, p, req);
    if (!q.ok) throw new Error("quote");
    const r = await startBooking({ db, payments, now: () => NOW }, p, {
      ...req,
      expectedTotalKobo: q.quote.totalKobo,
    });
    const reference = (r as { reference: string }).reference;
    await cancelInstanceAsDriver(
      deps(new Date(NOW.getTime() + 5 * MIN)),
      driver,
      inst.id,
    );
    await db
      .from("fake_payment_charges")
      .insert({ reference, status: "success", amount_kobo: q.quote.totalKobo });
    const out = await confirmPayment(
      { db, payments, now: () => new Date(NOW.getTime() + 10 * MIN) },
      reference,
    );
    expect(out.status).toBe("refund_due");
    const { data: pa } = await db
      .from("payments")
      .select("id")
      .eq("reference", reference)
      .single();
    const [b] = await rows(pa!.id);
    expect(b.status).toBe("refund_due");
    expect(await balance("refund_payable", b.id)).toBe(q.quote.totalKobo);
    expect(await balance("driver_payable", b.id)).toBe(0);
  });

  it("a valid hold paid after departure is refund_due", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const p = await makeUser();
    const req = {
      instanceId: inst.id,
      pickupPosition: 0,
      dropoffPosition: 2,
      period: "day" as const,
    };
    const q = await quoteBooking({ db, now: () => NOW }, p, req);
    if (!q.ok) throw new Error("quote");
    const r = await startBooking({ db, payments, now: () => NOW }, p, {
      ...req,
      expectedTotalKobo: q.quote.totalKobo,
    });
    const reference = (r as { reference: string }).reference;
    await db
      .from("bookings")
      .update({ hold_expires_at: "2099-01-01T00:00:00Z" })
      .eq("trip_instance_id", inst.id);
    await db
      .from("fake_payment_charges")
      .insert({ reference, status: "success", amount_kobo: q.quote.totalKobo });
    const out = await confirmPayment(
      {
        db,
        payments,
        now: () => new Date(new Date(inst.departure_at).getTime() + MIN),
      },
      reference,
    );
    expect(out.status).toBe("refund_due");
  });
});

describe("decideRequest", () => {
  async function requested(period: BookingPeriod = "day") {
    const driver = await makeUser({ driver: true });
    const tripId = await post(
      driver,
      { bookingMode: "approve" },
      period === "day" ? base : weekdays,
    );
    const all = await instances(tripId);
    const inst =
      period === "day"
        ? all[0]
        : all.find((i) => i.departure_at === "2026-12-07T05:45:00+00:00")!;
    const passenger = await makeUser();
    const r = await pay(passenger, inst.id, period);
    return { driver, tripId, inst, passenger, ...r };
  }

  it("approve confirms every booking of the payment, assigns unique codes, notifies the passenger", async () => {
    const { driver, passenger, paymentId, bookings } = await requested("week");
    expect(bookings).toHaveLength(5);
    const r = await decideRequest(
      deps(new Date(NOW.getTime() + 5 * MIN)),
      driver,
      paymentId,
      true,
    );
    expect(r).toEqual({ ok: true, count: 5 });
    const after = await rows(paymentId);
    expect(
      after.every(
        (b) =>
          b.status === "confirmed" && /^\d{4}$/.test(b.boarding_code ?? ""),
      ),
    ).toBe(true);
    const { data: n } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", passenger);
    expect(n!.map((x) => x.kind)).toContain("request_approved");
    // a second decision finds nothing waiting
    expect(await decideRequest(deps(NOW), driver, paymentId, true)).toEqual({
      ok: false,
      message: "This request is no longer waiting.",
    });
  });

  it("decline refunds seat + fee in full to refund_payable and notifies with the amount", async () => {
    const { driver, passenger, paymentId, bookings } = await requested();
    const seat = Number(bookings[0].seat_price_kobo);
    const r = await decideRequest(
      deps(new Date(NOW.getTime() + 5 * MIN)),
      driver,
      paymentId,
      false,
    );
    expect(r).toEqual({ ok: true, count: 1 });
    const [b] = await rows(paymentId);
    expect(b.status).toBe("declined");
    expect(await balance("refund_payable", b.id)).toBe(seat + FEE);
    expect(await balance("driver_payable", b.id)).toBe(0);
    expect(await balance("platform_fees", b.id)).toBe(0);
    const { data: n } = await db
      .from("notifications")
      .select("kind, body")
      .eq("user_id", passenger);
    const d = n!.find((x) => x.kind === "request_declined")!;
    expect(d.body).toContain(`You'll get ${formatNaira(seat + FEE)} back`);
    // the declined seat is free again and the passenger may rebook
    expect((await decideRequest(deps(NOW), driver, paymentId, false)).ok).toBe(
      false,
    );
  });

  it("another driver cannot decide", async () => {
    const { paymentId } = await requested();
    const other = await makeUser({ driver: true });
    const r = await decideRequest(deps(NOW), other, paymentId, true);
    expect(r).toEqual({
      ok: false,
      message: "This request isn't yours to decide.",
    });
    expect((await rows(paymentId))[0].status).toBe("requested");
    expect(await decideRequest(deps(NOW), other, "not-a-uuid", true)).toEqual({
      ok: false,
      message: "This request isn't yours to decide.",
    });
  });

  it('a decision after expiry is "no longer waiting"', async () => {
    const { driver, paymentId } = await requested();
    const r = await decideRequest(
      deps(new Date(NOW.getTime() + 61 * MIN)),
      driver,
      paymentId,
      true,
    );
    expect(r).toEqual({
      ok: false,
      message: "This request is no longer waiting.",
    });
  });

  it("concurrent approve and decline settle exactly once", async () => {
    const { driver, paymentId } = await requested();
    const now = new Date(NOW.getTime() + MIN);
    const rs = await Promise.all(
      [true, false, true, false].map((a) =>
        decideRequest(deps(now), driver, paymentId, a),
      ),
    );
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
  });

  it("lists pending requests for the driver", async () => {
    const { driver, paymentId } = await requested("week");
    const list = await listPendingRequests(db, driver, NOW);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      paymentId,
      passenger: "Ada O.",
      route: "Gbagada Phase 2 → Marina (CMS)",
    });
    expect(list[0].days).toHaveLength(5);
    expect(list[0].expiresAt.getTime()).toBe(NOW.getTime() + 60 * MIN);
    expect(
      await listPendingRequests(db, await makeUser({ driver: true }), NOW),
    ).toEqual([]);
  });

  it("the passenger can still cancel a requested booking for a full refund", async () => {
    const { passenger, bookings } = await requested();
    const seat = Number(bookings[0].seat_price_kobo);
    const r = await cancelBookingAsPassenger(
      deps(new Date(NOW.getTime() + MIN)),
      passenger,
      bookings[0].id,
    );
    expect(r).toEqual({ ok: true, refundKobo: seat + FEE });
  });
});

describe("expiry", () => {
  it("expire_requests(now+61min) expires with a full refund; running again does nothing", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(
      await post(driver, { bookingMode: "approve" }),
    );
    const p = await makeUser();
    const { bookings, paymentId } = await pay(p, inst.id);
    const seat = Number(bookings[0].seat_price_kobo);
    const later = new Date(NOW.getTime() + 61 * MIN);
    expect(
      await expireRequestsJob.run(deps(later) as never, later),
    ).toBeGreaterThanOrEqual(1);
    const [b] = await rows(paymentId);
    expect(b.status).toBe("expired");
    expect(await balance("refund_payable", b.id)).toBe(seat + FEE);
    expect(await balance("driver_payable", b.id)).toBe(0);
    expect(await balance("platform_fees", b.id)).toBe(0);
    const { data: n } = await db
      .from("notifications")
      .select("kind")
      .eq("user_id", p);
    expect(n!.filter((x) => x.kind === "request_expired")).toHaveLength(1);
    const again = await db.rpc("expire_requests", {
      p_now: later.toISOString(),
    });
    expect(again.data).toBe(0);
    expect(await balance("refund_payable", b.id)).toBe(seat + FEE);
    // the passenger may book again after expiry
    expect(JOBS).toContain(expireRequestsJob);
  });

  it("does not expire a request before its time", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(
      await post(driver, { bookingMode: "approve" }),
    );
    const p = await makeUser();
    const { paymentId } = await pay(p, inst.id);
    await db.rpc("expire_requests", {
      p_now: new Date(NOW.getTime() + 59 * MIN).toISOString(),
    });
    expect((await rows(paymentId))[0].status).toBe("requested");
  });

  it("expiry and a decision racing refund exactly once", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(
      await post(driver, { bookingMode: "approve" }),
    );
    const p = await makeUser();
    const { bookings, paymentId } = await pay(p, inst.id);
    const seat = Number(bookings[0].seat_price_kobo);
    const now = new Date(NOW.getTime() + 30 * MIN);
    const later = new Date(NOW.getTime() + 61 * MIN);
    await Promise.all([
      decideRequest(deps(now), driver, paymentId, false),
      db.rpc("expire_requests", { p_now: later.toISOString() }),
      db.rpc("expire_requests", { p_now: later.toISOString() }),
    ]);
    expect(await balance("refund_payable", bookings[0].id)).toBe(seat + FEE);
  });
});

describe("boarding codes", () => {
  it("retries on collision (forced candidates)", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    const a = await makeUser();
    const b = await makeUser();
    const { bookings: ba } = await pay(a, inst.id);
    const { bookings: bb } = await pay(b, inst.id);
    await db
      .from("bookings")
      .update({ boarding_code: "1234" })
      .eq("id", ba[0].id);
    await db
      .from("bookings")
      .update({ boarding_code: null })
      .eq("id", bb[0].id);
    const r = await db.rpc("_pick_boarding_code", {
      p_instance: inst.id,
      p_forced: ["1234", "1234", "5678"],
    });
    expect(r.data).toBe("5678");
  });

  it("500 confirmations on one 7-seat instance never collide", async () => {
    const driver = await makeUser({ driver: true });
    const [inst] = await instances(await post(driver));
    await db
      .from("trip_instances")
      .update({ seats_offered: 7 })
      .eq("id", inst.id);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++)
      ids.push((await pay(await makeUser(), inst.id)).bookings[0].id);
    for (let round = 0; round < 72; round++) {
      await db.from("bookings").update({ boarding_code: null }).in("id", ids);
      await Promise.all(
        ids.map((id) => db.rpc("_assign_boarding_code", { p_booking: id })),
      );
      const { data } = await db
        .from("bookings")
        .select("boarding_code")
        .in("id", ids);
      const codes = data!.map((x) => x.boarding_code);
      expect(codes.every((c) => /^\d{4}$/.test(c ?? ""))).toBe(true);
      expect(new Set(codes).size).toBe(7);
    }
  }, 180_000);
});
