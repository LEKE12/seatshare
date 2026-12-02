import type { Job } from "./run";

/** Moves each earned driver share to driver_available once release_after_minutes have passed. Returns the bookings released. */
export const releaseJob: Job = {
  name: "release",
  async run({ db }, now) {
    const { data, error } = await db.rpc("due_releases", {
      p_now: now.toISOString(),
    });
    if (error) throw new Error(error.message);
    let released = 0;
    for (const id of (data ?? []) as string[]) {
      try {
        const { data: kobo, error: e } = await db.rpc("release_booking", {
          p_booking: id,
          p_now: now.toISOString(),
        });
        if (e) throw new Error(e.message);
        if (Number(kobo) > 0) released++; // 0: another runner released it first
      } catch (e) {
        console.error("release failed for booking", id, e);
      }
    }
    return released;
  },
};
