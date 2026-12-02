import { notifyTripEnded, type EndResult } from "@/features/tripday/end";
import type { Job } from "./run";

/** Ends in-progress trips the driver forgot, once the last stop plus the auto-end delay has passed. */
export const autoEndJob: Job = {
  name: "auto-end",
  async run({ db, notifier }, now) {
    const { data, error } = await db.rpc("auto_end_instances", {
      p_now: now.toISOString(),
    });
    if (error) throw new Error(error.message);
    const results = (data ?? []) as unknown as EndResult[];
    for (const r of results) await notifyTripEnded({ db, notifier }, r);
    return results.length;
  },
};
