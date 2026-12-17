import type { Job } from "./run";

/** Deletes search_events older than 6 months. Returns the rows deleted. */
export const purgeSearchEventsJob: Job = {
  name: "purge-search-events",
  async run({ db }, now) {
    const { data, error } = await db.rpc("purge_search_events", { p_now: now.toISOString() });
    if (error) throw new Error(error.message);
    return Number(data ?? 0);
  },
};
