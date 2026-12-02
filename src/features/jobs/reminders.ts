import { notify } from "@/features/notify/notify";
import { lagosTime } from "@/lib/time/lagos";
import type { Job } from "./run";

// Not imported from chat.ts: that module is server-only and jobs also run from scripts.
function displayName(
  p: { first_name: string | null; last_name: string | null } | undefined,
): string {
  const first = (p?.first_name ?? "").trim();
  const initial = (p?.last_name ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${first} ${initial}.` : first;
}

type BookingRow = {
  r_booking: string;
  r_passenger: string;
  r_driver: string;
  r_code: string | null;
  r_pickup_name: string;
  r_pickup_at: string;
};
type DriverRow = {
  r_instance: string;
  r_driver: string;
  r_departure_at: string;
  r_first_stop: string;
  r_passengers: number;
};

/** 60 and 15 minute reminders. Rows are claimed (and marked) in SQL, so reruns and overlapping runs send nothing twice. */
export const remindersJob: Job = {
  name: "reminders",
  async run({ db, notifier }, now) {
    let sent = 0;
    for (const kind of [60, 15] as const) {
      const { data: bookings, error } = await db.rpc(
        "claim_booking_reminders",
        {
          p_now: now.toISOString(),
          p_kind: kind,
        },
      );
      if (error) throw new Error(error.message);
      const rows = (bookings ?? []) as BookingRow[];
      const driverIds = [...new Set(rows.map((r) => r.r_driver))];
      const { data: profiles } = driverIds.length
        ? await db
            .from("profiles")
            .select("id, first_name, last_name")
            .in("id", driverIds)
        : { data: [] };
      for (const r of rows) {
        sent++;
        try {
          const driver = displayName(
            (profiles ?? []).find((p) => p.id === r.r_driver),
          );
          await notify(
            { db, notifier },
            r.r_passenger,
            {
              kind: "reminder",
              title:
                kind === 60 ? "Ride in about an hour" : "Ride in 15 minutes",
              body: `Your ride with ${driver} picks you up at ${r.r_pickup_name} at ${lagosTime(new Date(r.r_pickup_at))}.${r.r_code ? ` Boarding code ${r.r_code}.` : ""}`,
              url: `/rides/${r.r_booking}`,
            },
            { sms: kind === 60 },
          );
        } catch (e) {
          console.error("reminder notification failed:", e);
        }
      }
      const { data: drivers, error: derr } = await db.rpc(
        "claim_driver_reminders",
        {
          p_now: now.toISOString(),
          p_kind: kind,
        },
      );
      if (derr) throw new Error(derr.message);
      for (const r of (drivers ?? []) as DriverRow[]) {
        sent++;
        try {
          await notify(
            { db, notifier },
            r.r_driver,
            {
              kind: "reminder",
              title:
                kind === 60 ? "Trip in about an hour" : "Trip in 15 minutes",
              body: `Your trip leaves ${r.r_first_stop} at ${lagosTime(new Date(r.r_departure_at))} with ${r.r_passengers} passenger${r.r_passengers === 1 ? "" : "s"}.`,
              url: "/drive",
            },
            { sms: kind === 60 },
          );
        } catch (e) {
          console.error("driver reminder notification failed:", e);
        }
      }
    }
    return sent;
  },
};
