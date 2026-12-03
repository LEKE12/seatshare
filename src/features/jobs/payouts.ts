import { payoutDriver, redrivePendingPayouts } from "@/features/settlement/payouts";
import { getPolicySettings } from "@/features/policy/settings";
import { STALE_PENDING_MINUTES } from "./refunds";
import type { Job } from "./run";

/** Pays every driver whose available balance reaches payout_min_kobo and who has a verified bank account. Returns payouts made. */
export const payoutsJob: Job = {
  name: "payouts",
  async run(deps, now) {
    let n = 0;
    try {
      n += await redrivePendingPayouts({ ...deps, now: () => now }, now, STALE_PENDING_MINUTES);
    } catch (e) {
      console.error("payout re-drive failed:", e);
    }
    const { data, error } = await deps.db.rpc("due_payouts", { p_now: now.toISOString() });
    if (error) throw new Error(error.message);
    const { payoutMinKobo } = await getPolicySettings(deps.db);
    for (const row of (data ?? []) as Array<{ driver_id: string }>) {
      try {
        const r = await payoutDriver(
          { ...deps, now: () => now },
          row.driver_id,
          payoutMinKobo,
        );
        if (r.ok) n++;
      } catch (e) {
        console.error("payout failed for driver", row.driver_id, e);
      }
    }
    return n;
  },
};
