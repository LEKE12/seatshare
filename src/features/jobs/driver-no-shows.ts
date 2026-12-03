import {
  notifyDriverCancel,
  type InstanceResult,
} from "@/features/cancel/notify-cancel";
import type { Job } from "./run";

/**
 * Cancels scheduled trips with live bookings the driver never started within the policy window after departure:
 * full refunds, a strike and the late fee. A cancelled instance is no longer scheduled, so a rerun finds nothing.
 */
export const driverNoShowsJob: Job = {
  name: "driver-no-shows",
  async run({ db, notifier }, now) {
    const { data, error } = await db.rpc("cancel_no_show_instances", {
      p_now: now.toISOString(),
    });
    if (error) throw new Error(error.message);
    const results = (data ?? []) as unknown as InstanceResult[];
    for (const r of results) {
      try {
        await notifyDriverCancel({ db, notifier }, r);
      } catch (e) {
        console.error("driver no-show notification failed for driver", r.driver_id, r.departure_at, e);
      }
    }
    return results.length;
  },
};
