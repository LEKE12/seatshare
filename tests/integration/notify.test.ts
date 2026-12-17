import { randomInt } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { FakeMapsProvider } from "@/features/maps/fake-provider";
import { postTrip, type NewTripInput } from "@/features/trips/post-trip";
import { FakePaymentProvider } from "@/features/booking/payments/fake-provider";
import { quoteBooking } from "@/features/booking/quote";
import { startBooking } from "@/features/booking/start-booking";
import { confirmPayment } from "@/features/booking/confirm-payment";
import { searchTrips } from "@/features/search/search";
import { getPolicySettings } from "@/features/policy/settings";
import { notify } from "@/features/notify/notify";
import { FakeNotifier } from "@/features/notify/fake-notifier";
import { runJobs, JOBS, type Job } from "@/features/jobs/run";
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
const NOW = new Date("2026-12-02T09:00:00Z");
const payments = new FakePaymentProvider(db);
const notifier = new FakeNotifier(db);

async function makeUser(
  opts: { driver?: boolean; first?: string } = {},
): Promise<{ id: string; phone: string }> {
  const phone = `2347${String(randomInt(0, 1_000_000_000)).padStart(9, "0")}`;
  const { data, error } = await db.auth.admin.createUser({
    phone,
    phone_confirm: true,
  });
  if (error || !data.user) throw error ?? new Error("no user");
  created.push(data.user.id);
  await db
    .from("profiles")
    .update({
      first_name: opts.first ?? "Tunde",
      last_name: "Bakare",
      date_of_birth: "1990-01-01",
      gender: "female",
      verification_status: "verified",
    })
    .eq("id", data.user.id)
    .throwOnError();
  if (opts.driver) {
    await db
      .from("driver_applications")
      .insert({
        user_id: data.user.id,
        status: "approved",
        plate: `T${randomInt(100000, 999999)}XY`,
        make: "Toyota",
        model: "Corolla",
        colour: "silver",
        seats: 4,
      })
      .throwOnError();
  }
  return { id: data.user.id, phone };
}

const oneOff: NewTripInput = {
  kind: "one_off",
  oneOffDate: "2026-12-03",
  placeIds: ["gbagada-2", "yaba", "marina"],
  departureTime: "06:45",
  seatsOffered: 1,
  ratePerKmKobo: 4000,
  womenOnly: false,
  noSmoking: true,
  hasAc: true,
  quietRide: false,
};

async function booked() {
  const driver = await makeUser({ driver: true });
  const passenger = await makeUser({ first: "Ada" });
  const r = await postTrip({ db, maps, now: () => NOW }, driver.id, oneOff);
  if (!r.ok) throw new Error(r.message);
  const { data: insts } = await db
    .from("trip_instances")
    .select("id")
    .eq("trip_id", r.tripId);
  const instanceId = insts![0].id;
  const req = {
    instanceId,
    pickupPosition: 0,
    dropoffPosition: 2,
    period: "day" as const,
  };
  const q = await quoteBooking({ db, now: () => NOW }, passenger.id, req);
  if (!q.ok) throw new Error(q.message);
  const s = await startBooking({ db, payments, now: () => NOW }, passenger.id, {
    ...req,
    expectedTotalKobo: q.quote.totalKobo,
  });
  if (!s.ok) throw new Error(s.message);
  const reference = (s as { reference: string }).reference;
  await db
    .from("fake_payment_charges")
    .insert({ reference, status: "success", amount_kobo: q.quote.totalKobo })
    .throwOnError();
  return { driver, passenger, instanceId, reference };
}

afterEach(async () => {
  for (const id of created.splice(0)) {
    if ((await db.from("profiles").select("id").eq("id", id)).data?.length)
      await deleteUserAndData(db, id, new FakeNotifier(db), () => NOW);
  }
});

describe("policy settings", () => {
  it("returns the seeded values", async () => {
    const p = await getPolicySettings(db);
    expect(p.passengerFullRefundHours).toBe(12);
    expect(p.driverLateCancelFeeKobo).toBe(100000);
    expect(p.releaseAfterMinutes).toBe(120);
    expect(p.boardingLockMinutes).toBe(10);
  });
});

describe("notify", () => {
  it("inserts a notification and push + SMS outbox rows", async () => {
    const u = await makeUser();
    await notify(
      { db, notifier },
      u.id,
      { kind: "warning", title: "Hello", body: "World", url: "/x" },
      { sms: true },
    );
    const { data: n } = await db
      .from("notifications")
      .select("kind, title, body, url, read_at")
      .eq("user_id", u.id);
    expect(n).toEqual([
      {
        kind: "warning",
        title: "Hello",
        body: "World",
        url: "/x",
        read_at: null,
      },
    ]);
    const { data: out } = await db
      .from("fake_outbox")
      .select("channel, to_user, to_phone")
      .or(`to_user.eq.${u.id},to_phone.eq.+${u.phone}`);
    expect(out!.map((o) => o.channel).sort()).toEqual(["push", "sms"]);
    expect(out!.find((o) => o.channel === "push")!.to_user).toBe(u.id);
    expect(out!.find((o) => o.channel === "sms")!.to_phone).toBe(`+${u.phone}`);
  });

  it("sends no SMS without opts.sms", async () => {
    const u = await makeUser();
    await notify({ db, notifier }, u.id, {
      kind: "warning",
      title: "Hi",
      body: "There",
    });
    const { data: out } = await db
      .from("fake_outbox")
      .select("channel")
      .eq("to_user", u.id);
    expect(out!.map((o) => o.channel)).toEqual(["push"]);
  });

  it("skips SMS silently for a removed placeholder phone", async () => {
    const u = await makeUser();
    await db
      .from("profiles")
      .update({ phone: `removed-${u.id}` })
      .eq("id", u.id)
      .throwOnError();
    await notify(
      { db, notifier },
      u.id,
      { kind: "warning", title: "Hi", body: "There" },
      { sms: true },
    );
    const { data: out } = await db
      .from("fake_outbox")
      .select("channel")
      .eq("to_user", u.id);
    expect(out!.map((o) => o.channel)).toEqual(["push"]);
  });
});

describe("confirmPayment notifications", () => {
  it("notifies passenger and driver once per payment", async () => {
    const { driver, passenger, reference } = await booked();
    const deps = {
      db,
      payments,
      notifier,
      now: () => new Date(NOW.getTime() + 60_000),
    };
    expect((await confirmPayment(deps, reference)).status).toBe("confirmed");
    const mine = (
      await db
        .from("notifications")
        .select("title, url")
        .eq("user_id", passenger.id)
    ).data;
    expect(mine).toEqual([{ title: "Your ride is booked", url: "/bookings" }]);
    const theirs = (
      await db.from("notifications").select("title").eq("user_id", driver.id)
    ).data;
    expect(theirs).toEqual([{ title: "New passenger: Ada B." }]);
    expect((await confirmPayment(deps, reference)).status).toBe(
      "already_processed",
    );
    expect(
      (await db.from("notifications").select("id").eq("user_id", passenger.id))
        .data,
    ).toHaveLength(1);
    expect(
      (await db.from("notifications").select("id").eq("user_id", driver.id))
        .data,
    ).toHaveLength(1);
  });
});

describe("live seats", () => {
  it("a boarded booking still counts as a taken seat in search", async () => {
    const { driver, reference } = await booked();
    await confirmPayment(
      { db, payments, now: () => new Date(NOW.getTime() + 60_000) },
      reference,
    );
    const search = () =>
      searchTrips({ db, maps, now: () => NOW }, null, {
        fromPlaceId: "gbagada-2",
        toPlaceId: "marina",
        date: "2026-12-03",
      });
    const { data: tr } = await db
      .from("trips")
      .select("id")
      .eq("driver_id", driver.id)
      .single();
    const has = async () => {
      const f = await search();
      return f.ok && JSON.stringify(f.results).includes(tr!.id);
    };
    expect(await has()).toBe(false); // 1 seat, confirmed
    await db
      .from("bookings")
      .update({ status: "boarded" })
      .eq(
        "payment_id",
        (
          await db
            .from("payments")
            .select("id")
            .eq("reference", reference)
            .single()
        ).data!.id,
      )
      .throwOnError();
    expect(await has()).toBe(false); // still taken
  });
});

describe("runJobs", () => {
  const deps = { db, notifier, payments };
  it("returns {} with no jobs", async () => {
    expect(JOBS.map((j) => j.name)).toEqual([
      "expire-requests",
      "reminders",
      "driver-no-shows",
      "auto-end",
      "unconfirmed",
      "release",
      "refunds",
      "payouts",
      "invoices",
      "low-balance",
      "purge-search-events",
    ]);
    expect(await runJobs(deps, NOW, [])).toEqual({});
  });
  it("a failing job does not stop the others", async () => {
    const jobs: Job[] = [
      { name: "a", run: async () => 2 },
      {
        name: "boom",
        run: async () => {
          throw new Error("x");
        },
      },
      { name: "c", run: async () => 5 },
    ];
    expect(await runJobs(deps, NOW, jobs)).toEqual({ a: 2, boom: 0, c: 5 });
  });
});
