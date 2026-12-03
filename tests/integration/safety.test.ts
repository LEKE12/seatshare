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
import { createShareLink, readShareLink } from "@/features/safety/share";
import { addEmergencyContact } from "@/features/safety/contacts";
import { raiseEmergency } from "@/features/safety/emergency";
import { resolveAlert } from "@/features/safety/admin";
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

const RUN = String(randomInt(0, 1_000_000)).padStart(6, "0");
const local = (n: number) => `0803${RUN}${n}`;
const intl = (n: number) => `+234803${RUN}${n}`;
const APP_URL = "http://localhost:3000";
const deps = (now: Date) => ({
  db,
  notifier: new FakeNotifier(db),
  appUrl: APP_URL,
  now: () => now,
});
const at = (dep: Date, minutes: number) => new Date(dep.getTime() + minutes * MIN);

afterEach(async () => {
  for (const id of created.splice(0))
    await deleteUserAndData(db, id, new FakeNotifier(db));
});

async function setup() {
  const driver = await makeUser({ driver: true });
  const tripId = await post(driver, { oneOffDate: "2026-12-02", departureTime: "10:30" });
  const [inst] = await instances(tripId);
  const dep = new Date(inst.departure_at);
  const passenger = await makeUser();
  const { bookings } = await pay(passenger, inst.id);
  return { driver, tripId, inst, dep, passenger, bookingId: bookings[0].id };
}
async function outbox(phoneOrUser: { phone?: string; user?: string }) {
  const q = db.from("fake_outbox").select("channel, body, to_phone, to_user");
  const { data } = phoneOrUser.phone
    ? await q.eq("to_phone", phoneOrUser.phone)
    : await q.eq("to_user", phoneOrUser.user!);
  return data ?? [];
}

describe("share link", () => {
  it("makes a 43-char token url, reuses it, and refuses other people", async () => {
    const s = await setup();
    const r = await createShareLink(deps(NOW), s.passenger, s.bookingId);
    expect(r.ok).toBe(true);
    const url = (r as { url: string }).url;
    expect(url).toMatch(new RegExp(`^${APP_URL}/share/[A-Za-z0-9_-]{43}$`));
    expect(await createShareLink(deps(NOW), s.passenger, s.bookingId)).toEqual({ ok: true, url });
    const other = await makeUser();
    expect((await createShareLink(deps(NOW), other, s.bookingId)).ok).toBe(false);
    expect((await createShareLink(deps(NOW), s.driver, s.bookingId)).ok).toBe(false);
    expect((await createShareLink(deps(NOW), s.passenger, "nope")).ok).toBe(false);
  });

  it("reads waiting, on_the_way with freshness, ended, and expires", async () => {
    const s = await setup();
    const url = ((await createShareLink(deps(NOW), s.passenger, s.bookingId)) as { url: string }).url;
    const token = url.split("/").pop()!;
    expect(await readShareLink(db, "x".repeat(43), NOW)).toBeNull();
    const w = await readShareLink(db, token, NOW);
    expect(w).toMatchObject({ driver: "Bisi L.", status: "waiting", freshness: { state: "none" }, location: null });
    expect(w!.car).toMatch(/silver Toyota Corolla/i);
    expect(w!.plate).toMatch(/^T\d+XY$/);
    expect(w!.route).toContain("→");
    expect(JSON.stringify(w)).not.toMatch(/Ada|Okafor|instance|booking|\+?\d{7,}/);
    await startTrip(deps(at(s.dep, 0)), s.driver, s.inst.id);
    const xy = (await db.rpc("trip_stops_xy", { p_trip: s.tripId })).data![0];
    await updateLocation(deps(at(s.dep, 1)), s.driver, s.inst.id, { lat: xy.lat, lng: xy.lng, accuracyM: 5 });
    const live = await readShareLink(db, token, at(s.dep, 1));
    expect(live).toMatchObject({ status: "on_the_way", freshness: { state: "live" } });
    expect(live!.location).toEqual({ lat: expect.any(Number), lng: expect.any(Number) });
    const stale = await readShareLink(db, token, at(s.dep, 10));
    expect(stale!.freshness.state).toBe("stale");
    expect(stale!.freshness.label).toMatch(/^Last seen \d+ min ago/);
    // ended
    await db.from("trip_instances").update({ status: "completed", ended_at: at(s.dep, 20).toISOString() }).eq("id", s.inst.id);
    expect((await readShareLink(db, token, at(s.dep, 50)))!.status).toBe("ended");
    expect(await readShareLink(db, token, at(s.dep, 20 + 61))).toBeNull();
    // cancelled
    await db.from("trip_instances").update({ status: "cancelled", ended_at: null }).eq("id", s.inst.id);
    expect(await readShareLink(db, token, at(s.dep, 21))).toBeNull();
  });
});

describe("share link follows the booking", () => {
  async function linked() {
    const s = await setup();
    const url = ((await createShareLink(deps(NOW), s.passenger, s.bookingId)) as { url: string }).url;
    return { ...s, token: url.split("/").pop()! };
  }
  it("is dead once the booking is cancelled", async () => {
    const s = await linked();
    expect(await readShareLink(db, s.token, NOW)).not.toBeNull();
    await db.from("bookings").update({ status: "cancelled_by_passenger" }).eq("id", s.bookingId);
    expect(await readShareLink(db, s.token, NOW)).toBeNull();
  });
  it("shows ended with no location after drop-off, then expires after 1 h", async () => {
    const s = await linked();
    await startTrip(deps(at(s.dep, 0)), s.driver, s.inst.id);
    const xy = (await db.rpc("trip_stops_xy", { p_trip: s.tripId })).data![0];
    await updateLocation(deps(at(s.dep, 1)), s.driver, s.inst.id, { lat: xy.lat, lng: xy.lng, accuracyM: 5 });
    await db.from("bookings").update({ status: "completed", dropped_at: at(s.dep, 30).toISOString() }).eq("id", s.bookingId);
    const r = await readShareLink(db, s.token, at(s.dep, 31));
    expect(r).toMatchObject({ status: "ended", freshness: { state: "none" } });
    expect(await readShareLink(db, s.token, at(s.dep, 30 + 59))).not.toBeNull();
    expect(await readShareLink(db, s.token, at(s.dep, 30 + 61))).toBeNull();
  });
  it("emergency on a cancelled booking texts no link", async () => {
    const s = await setup();
    await addEmergencyContact(deps(NOW), s.passenger, { name: "Mum", phone: local(9) });
    await db.from("bookings").update({ status: "cancelled_by_passenger" }).eq("id", s.bookingId);
    expect(await raiseEmergency(deps(NOW), s.passenger, { bookingId: s.bookingId })).toEqual({ ok: true, contactsAlerted: 1 });
    const m = await outbox({ phone: intl(9) });
    expect(m[0].body).toBe("SeatShare alert: Ada O. pressed the emergency button. If you can't reach them, call 112.");
    const { data } = await db.from("share_links").select("token").eq("booking_id", s.bookingId);
    expect(data).toHaveLength(0);
  });
  it("admin SMS still goes out when push fails", async () => {
    const s = await setup();
    const admin = await makeUser();
    await db.from("profiles").update({ is_admin: true }).eq("id", admin);
    const base = new FakeNotifier(db);
    const noPush = { push: async () => { throw new Error("push down"); }, sms: base.sms.bind(base) };
    await raiseEmergency({ ...deps(NOW), notifier: noPush }, s.passenger, {});
    const { data: prof } = await db.from("profiles").select("phone").eq("id", admin).single();
    expect(await outbox({ phone: prof!.phone! })).toHaveLength(1);
  });
});

describe("emergency contacts", () => {
  it("normalises the phone, rejects bad ones and a fourth contact", async () => {
    const u = await makeUser();
    expect((await addEmergencyContact(deps(NOW), u, { name: "Mum", phone: "08031234567" })).ok).toBe(true);
    const { data } = await db.from("emergency_contacts").select("phone").eq("user_id", u);
    expect(data).toEqual([{ phone: "+2348031234567" }]);
    expect((await addEmergencyContact(deps(NOW), u, { name: "Bad", phone: "123" })).ok).toBe(false);
    expect((await addEmergencyContact(deps(NOW), u, { name: " ", phone: "08031234568" })).ok).toBe(false);
    expect((await addEmergencyContact(deps(NOW), u, { name: "Dad", phone: "08031234568" })).ok).toBe(true);
    expect((await addEmergencyContact(deps(NOW), u, { name: "Sis", phone: "08031234569" })).ok).toBe(true);
    expect(await addEmergencyContact(deps(NOW), u, { name: "Four", phone: "08031234560" })).toEqual({
      ok: false,
      message: "You can save up to 3 contacts.",
    });
  });
});

describe("raiseEmergency", () => {
  it("passenger: texts each contact the share url, creates an alert and notifies admins", async () => {
    const s = await setup();
    await addEmergencyContact(deps(NOW), s.passenger, { name: "Mum", phone: local(1) });
    await addEmergencyContact(deps(NOW), s.passenger, { name: "Dad", phone: local(2) });
    const admin = await makeUser();
    await db.from("profiles").update({ is_admin: true }).eq("id", admin);
    const r = await raiseEmergency(deps(NOW), s.passenger, { bookingId: s.bookingId, lat: 6.5, lng: 3.4 });
    expect(r).toEqual({ ok: true, contactsAlerted: 2 });
    const { data: link } = await db.from("share_links").select("token").eq("booking_id", s.bookingId).single();
    for (const p of [intl(1), intl(2)]) {
      const m = await outbox({ phone: p });
      expect(m).toHaveLength(1);
      expect(m[0].body).toBe(
        `SeatShare alert: Ada O. pressed the emergency button during a ride. Live trip: ${APP_URL}/share/${link!.token}. If you can't reach them, call 112.`,
      );
    }
    const { data: alerts } = await db.from("emergency_alerts").select("*").eq("user_id", s.passenger);
    expect(alerts).toHaveLength(1);
    expect(alerts![0]).toMatchObject({ booking_id: s.bookingId, instance_id: s.inst.id, status: "open", lat: 6.5, lng: 3.4 });
    const adminOut = await outbox({ user: admin });
    expect(adminOut.some((o) => o.channel === "push" && /emergency/i.test(o.body))).toBe(true);
    const { data: n } = await db.from("notifications").select("kind").eq("user_id", admin).eq("kind", "emergency");
    expect(n).toHaveLength(1);
    // SMS is addressed by phone
    const { data: prof } = await db.from("profiles").select("phone").eq("id", admin).single();
    expect((await outbox({ phone: prof!.phone! })).length).toBe(1);
  });

  it("driver: no passenger link, 'while driving' with the last known stop", async () => {
    const s = await setup();
    await addEmergencyContact(deps(NOW), s.driver, { name: "Wife", phone: local(3) });
    await startTrip(deps(at(s.dep, 0)), s.driver, s.inst.id);
    const xy = (await db.rpc("trip_stops_xy", { p_trip: s.tripId })).data![0];
    await updateLocation(deps(at(s.dep, 1)), s.driver, s.inst.id, { lat: xy.lat, lng: xy.lng, accuracyM: 5 });
    const r = await raiseEmergency(deps(at(s.dep, 2)), s.driver, { instanceId: s.inst.id });
    expect(r).toEqual({ ok: true, contactsAlerted: 1 });
    const m = await outbox({ phone: intl(3) });
    expect(m[0].body).toMatch(/^SeatShare alert: Bisi L\. pressed the emergency button while driving\. Last known location near .+\. If you can't reach them, call 112\.$/);
    expect(m[0].body).not.toContain("/share/");
    const { data: alerts } = await db.from("emergency_alerts").select("instance_id, booking_id").eq("user_id", s.driver);
    expect(alerts).toEqual([{ instance_id: s.inst.id, booking_id: null }]);
  });

  it("works for a paused user, ignores someone else's trip context, and survives a failing send", async () => {
    const s = await setup();
    await addEmergencyContact(deps(NOW), s.passenger, { name: "Mum", phone: local(4) });
    await addEmergencyContact(deps(NOW), s.passenger, { name: "Dad", phone: local(5) });
    await db.from("profiles").update({ status: "paused" }).eq("id", s.passenger);
    const stranger = await makeUser();
    const r0 = await raiseEmergency(deps(NOW), stranger, { bookingId: s.bookingId });
    expect(r0).toEqual({ ok: true, contactsAlerted: 0 });
    const { data: a0 } = await db.from("emergency_alerts").select("booking_id, instance_id").eq("user_id", stranger);
    expect(a0).toEqual([{ booking_id: null, instance_id: null }]);
    const base = new FakeNotifier(db);
    const flaky = {
      push: base.push.bind(base),
      sms: async (phone: string, text: string) => {
        if (phone === intl(4)) throw new Error("boom");
        await base.sms(phone, text);
      },
    };
    const r = await raiseEmergency({ ...deps(NOW), notifier: flaky }, s.passenger, { bookingId: s.bookingId });
    expect(r).toEqual({ ok: true, contactsAlerted: 1 });
    expect(await outbox({ phone: intl(5) })).toHaveLength(1);
  });

  it("an admin resolves an alert with a note and it is audited", async () => {
    const s = await setup();
    const admin = await makeUser();
    await db.from("profiles").update({ is_admin: true }).eq("id", admin);
    await raiseEmergency(deps(NOW), s.passenger, {});
    const { data: a } = await db.from("emergency_alerts").select("id").eq("user_id", s.passenger).single();
    expect((await resolveAlert({ db, now: () => NOW }, s.passenger, a!.id, "x")).ok).toBe(false);
    expect(await resolveAlert({ db, now: () => NOW }, admin, a!.id, "Called the driver, all fine")).toEqual({ ok: true });
    const { data: row } = await db.from("emergency_alerts").select("status, resolved_by, note").eq("id", a!.id).single();
    expect(row).toEqual({ status: "resolved", resolved_by: admin, note: "Called the driver, all fine" });
    const { data: log } = await db.from("admin_audit_log").select("action").eq("target_id", a!.id);
    expect(log).toEqual([{ action: "emergency_resolved" }]);
    expect((await resolveAlert({ db, now: () => NOW }, admin, a!.id, "again")).ok).toBe(false);
  });
});
