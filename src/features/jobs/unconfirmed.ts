import type { Job } from "./run";

/** Passengers who never answered "Did you ride?" are treated as having ridden after the release time. */
export const unconfirmedJob: Job = {
  name: "unconfirmed",
  async run({ db }, now) {
    const { data, error } = await db.rpc("complete_unconfirmed", {
      p_now: now.toISOString(),
    });
    if (error) throw new Error(error.message);
    return Number(data);
  },
};
