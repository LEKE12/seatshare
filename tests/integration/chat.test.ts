import { randomInt } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { FakeMapsProvider } from "@/features/maps/fake-provider";
import { postTrip, type NewTripInput } from "@/features/trips/post-trip";
import {
  getConversationHeader,
  listConversations,
  listFlaggedSenders,
  openConversation,
  sendMessage,
} from "@/features/chat/chat";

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
const HOUR = 3_600_000;

async function makeUser(
  opts: {
    gender?: "male" | "female";
    driver?: boolean;
    verified?: boolean;
  } = {},
): Promise<string> {
  const { gender = "female", driver = false, verified = true } = opts;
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
      first_name: "Tunde",
      last_name: "Bakare",
      date_of_birth: "1990-01-01",
      gender,
      verification_status: verified ? "verified" : "unverified",
    })
    .eq("id", data.user.id);
  if (e) throw e;
  if (driver) {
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

const oneOff = (womenOnly = false): NewTripInput => ({
  kind: "one_off",
  oneOffDate: "2026-12-03",
  placeIds: ["gbagada-2", "yaba", "marina"],
  departureTime: "06:45",
  seatsOffered: 3,
  ratePerKmKobo: 4000,
  womenOnly,
  noSmoking: true,
  hasAc: true,
  quietRide: false,
});
async function post(driver: string, womenOnly = false): Promise<string> {
  const r = await postTrip(
    { db, maps, now: () => NOW },
    driver,
    oneOff(womenOnly),
  );
  if (!r.ok) throw new Error(r.message);
  return r.tripId;
}
/** Confirmed booking for the passenger on the trip's instance, with the instance moved to departAt. */
async function confirmedBooking(
  tripId: string,
  passenger: string,
  departAt: Date,
) {
  const { data: inst } = await db
    .from("trip_instances")
    .select("id")
    .eq("trip_id", tripId)
    .single();
  await db
    .from("trip_instances")
    .update({ departure_at: departAt.toISOString() })
    .eq("id", inst!.id);
  const { data: pay, error: pe } = await db
    .from("payments")
    .insert({
      reference: `ss_chat_${randomInt(1e9)}`,
      passenger_id: passenger,
      amount_kobo: 15000,
      provider: "fake",
    })
    .select("id")
    .single();
  if (pe) throw pe;
  const { error } = await db.from("bookings").insert({
    payment_id: pay!.id,
    trip_instance_id: inst!.id,
    passenger_id: passenger,
    pickup_position: 0,
    dropoff_position: 2,
    segment_m: 1000,
    seat_price_kobo: 5000,
    booking_fee_kobo: 10000,
    status: "confirmed",
    hold_expires_at: NOW.toISOString(),
  });
  if (error) throw error;
}
async function open(user: string, tripId: string) {
  const r = await openConversation(db, user, tripId);
  if (!r.ok) throw new Error(r.message);
  return r.conversationId;
}

afterEach(async () => {
  for (const id of created.splice(0)) {
    await db.from("driver_applications").delete().eq("user_id", id);
    const { error } = await db.auth.admin.deleteUser(id);
    if (error) throw new Error(`cleanup failed for ${id}: ${error.message}`);
  }
});

describe("chat limits and checks", () => {
  it("rejects a message whose masked form exceeds 1000 characters", async () => {
    const driver = await makeUser({ driver: true });
    const p = await makeUser();
    const c = await open(p, await post(driver));
    const text = "0123456789,".repeat(90); // 990 chars, masks to longer text
    expect(text.length).toBeLessThanOrEqual(1000);
    expect(await sendMessage({ db }, p, c, text)).toEqual({
      ok: false,
      message: "Messages can be up to 1000 characters.",
    });
    const { count } = await db
      .from("messages")
      .select("id", { count: "exact", head: true })
      .eq("conversation_id", c);
    expect(count).toBe(0);
  });

  it("refuses an unverified sender", async () => {
    const driver = await makeUser({ driver: true });
    const p = await makeUser();
    const c = await open(p, await post(driver));
    await db
      .from("profiles")
      .update({ verification_status: "unverified" })
      .eq("id", p);
    expect(await sendMessage({ db }, p, c, "hi")).toEqual({
      ok: false,
      message: "Verify your identity to chat.",
    });
  });

  it("returns the latest message per conversation via SQL, and the header only to participants", async () => {
    const driver = await makeUser({ driver: true });
    const p = await makeUser();
    const c = await open(p, await post(driver));
    await sendMessage({ db, now: () => NOW }, p, c, "first");
    await sendMessage(
      { db, now: () => new Date(NOW.getTime() + 1000) },
      driver,
      c,
      "second",
    );
    await sendMessage(
      { db, now: () => new Date(NOW.getTime() + 2000) },
      p,
      c,
      "third",
    );
    const [row] = await listConversations(db, driver);
    expect(row.lastMessage).toBe("third");
    expect(await getConversationHeader(db, p, c)).toMatchObject({
      otherName: "Tunde B.",
    });
    expect(await getConversationHeader(db, await makeUser(), c)).toBeNull();
  });
});

describe("chat", () => {
  it("lets a passenger open a conversation, both sides talk, and masks phone numbers", async () => {
    const driver = await makeUser({ driver: true });
    const p = await makeUser();
    const trip = await post(driver);
    const c = await open(p, trip);
    expect(await open(p, trip)).toBe(c);
    expect(
      await sendMessage({ db, now: () => NOW }, p, c, "  hello  "),
    ).toEqual({ ok: true, flagged: false });
    expect(
      await sendMessage(
        { db, now: () => new Date(NOW.getTime() + 1000) },
        driver,
        c,
        "call me on 0803 123 4567",
      ),
    ).toEqual({ ok: true, flagged: true });
    const { data } = await db
      .from("messages")
      .select("body, flagged, flag_reasons, sender_id")
      .eq("conversation_id", c)
      .order("created_at");
    expect(data![0]).toMatchObject({ body: "hello", flagged: false });
    expect(data![1]).toMatchObject({
      body: "call me on [number hidden]",
      flagged: true,
      sender_id: driver,
    });
    expect(data![1].flag_reasons).toEqual(
      expect.arrayContaining(["phone_or_account", "off_app"]),
    );
    const list = await listConversations(db, p);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: c,
      otherName: "Tunde B.",
      lastMessage: "call me on [number hidden]",
    });
    expect(list[0].route).toMatch(/→/);
  });

  it("validates message text", async () => {
    const driver = await makeUser({ driver: true });
    const p = await makeUser();
    const c = await open(p, await post(driver));
    expect(await sendMessage({ db }, p, c, "   ")).toEqual({
      ok: false,
      message: "Type a message.",
    });
    expect(await sendMessage({ db }, p, c, "x".repeat(1001))).toEqual({
      ok: false,
      message: "Messages can be up to 1000 characters.",
    });
  });

  it("refuses unverified users, own trips and invisible women-only trips", async () => {
    const driver = await makeUser({ driver: true });
    const trip = await post(driver);
    expect(
      await openConversation(db, await makeUser({ verified: false }), trip),
    ).toEqual({ ok: false, message: "Verify your identity to chat." });
    expect((await openConversation(db, driver, trip)).ok).toBe(false);
    const womenTrip = await post(driver, true);
    expect(
      await openConversation(db, await makeUser({ gender: "male" }), womenTrip),
    ).toEqual({ ok: false, message: "This ride isn't available." });
    expect(
      (
        await openConversation(
          db,
          await makeUser({ gender: "female" }),
          womenTrip,
        )
      ).ok,
    ).toBe(true);
  });

  it("refuses non-participants and unknown conversations", async () => {
    const driver = await makeUser({ driver: true });
    const c = await open(await makeUser(), await post(driver));
    const stranger = await makeUser();
    expect(await sendMessage({ db }, stranger, c, "hi")).toEqual({
      ok: false,
      message: "This chat isn't available.",
    });
    expect(
      await sendMessage(
        { db },
        stranger,
        "00000000-0000-0000-0000-000000000000",
        "hi",
      ),
    ).toEqual({ ok: false, message: "This chat isn't available." });
  });

  it("closes chat for a stopped trip without a recent booking, keeps it open with one", async () => {
    const driver = await makeUser({ driver: true });
    const trip = await post(driver);
    const p1 = await makeUser();
    const p2 = await makeUser();
    const p3 = await makeUser();
    const c1 = await open(p1, trip);
    const c2 = await open(p2, trip);
    const trip2 = await post(driver);
    const c3 = await open(p3, trip2);
    await confirmedBooking(trip, p2, new Date(NOW.getTime() - 2 * HOUR));
    await confirmedBooking(trip2, p3, new Date(NOW.getTime() - 30 * HOUR));
    await db
      .from("trips")
      .update({ status: "stopped" })
      .in("id", [trip, trip2]);
    const deps = { db, now: () => NOW };
    expect(await sendMessage(deps, p1, c1, "hi")).toEqual({
      ok: false,
      message: "This chat has closed.",
    });
    expect(await sendMessage(deps, p2, c2, "hi")).toMatchObject({ ok: true });
    expect(await sendMessage(deps, driver, c2, "hi")).toMatchObject({
      ok: true,
    });
    expect(await sendMessage(deps, p3, c3, "hi")).toEqual({
      ok: false,
      message: "This chat has closed.",
    });
    // a passenger with a booking may still open a chat on the stopped trip
    expect((await openConversation(db, p2, trip)).ok).toBe(true);
    expect(await openConversation(db, await makeUser(), trip)).toEqual({
      ok: false,
      message: "This ride isn't available.",
    });
  });

  it("lists senders with at least 3 flagged messages in the last 7 days", async () => {
    const driver = await makeUser({ driver: true });
    const p = await makeUser();
    const q = await makeUser();
    const c = await open(p, await post(driver));
    const rows = (sender: string, n: number, at: Date) =>
      Array.from({ length: n }, () => ({
        conversation_id: c,
        sender_id: sender,
        body: "x",
        flagged: true,
        flag_reasons: ["off_app"],
        created_at: at.toISOString(),
      }));
    const { error } = await db
      .from("messages")
      .insert([
        ...rows(p, 3, new Date(NOW.getTime() - HOUR)),
        ...rows(q, 2, new Date(NOW.getTime() - HOUR)),
        ...rows(driver, 3, new Date(NOW.getTime() - 8 * 24 * HOUR)),
      ]);
    // q is not a participant but the table allows it for the service role; fine for this aggregate test
    if (error) throw error;
    const flagged = (await listFlaggedSenders(db, NOW)).filter((f) =>
      [p, q, driver].includes(f.userId),
    );
    expect(flagged).toEqual([
      {
        userId: p,
        name: "Tunde B.",
        count: 3,
        lastAt: new Date(NOW.getTime() - HOUR),
      },
    ]);
  });
});
