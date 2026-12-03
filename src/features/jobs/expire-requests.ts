import { notify } from "@/features/notify/notify";
import { refundedKobo } from "@/features/requests/refund-total";
import { formatNaira } from "@/lib/money";
import type { Job } from "./run";

/** Expires requests the driver did not answer in time and refunds them in full (once: reruns find nothing). */
export const expireRequestsJob: Job = {
  name: "expire-requests",
  async run({ db, notifier }, now) {
    const { data, error } = await db.rpc("expire_requests", {
      p_now: now.toISOString(),
    });
    if (error) throw new Error(error.message);
    const count = Number(data);
    if (count === 0) return 0;
    try {
      const { data: expired } = await db
        .from("bookings")
        .select("id, payment_id, passenger_id")
        .eq("status", "expired")
        .eq("cancelled_at", now.toISOString())
        .not("request_expires_at", "is", null);
      const byKey = new Map<string, { passenger: string; ids: string[] }>();
      for (const b of expired ?? []) {
        const g = byKey.get(b.payment_id) ?? {
          passenger: b.passenger_id as string,
          ids: [],
        };
        g.ids.push(b.id as string);
        byKey.set(b.payment_id, g);
      }
      for (const g of byKey.values()) {
        try {
          const refund = await refundedKobo(db, g.ids);
          await notify({ db, notifier }, g.passenger, {
            kind: "request_expired",
            title: "Request expired",
            body: `The driver did not answer in time. You'll get ${formatNaira(refund)} back.`,
            url: "/bookings",
          });
        } catch (e) {
          console.error("request_expired notification failed for", g.passenger, e);
        }
      }
    } catch (e) {
      console.error("expire-requests notification failed:", e);
    }
    return count;
  },
};
