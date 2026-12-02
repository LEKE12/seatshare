import { payoutDriver } from "@/features/settlement/payouts";
import { getPolicySettings } from "@/features/policy/settings";
import type { Job } from "./run";

/** Pays every driver whose available balance reaches payout_min_kobo and who has a verified bank account. Returns payouts made. */
export const payoutsJob: Job = {
  name: "payouts",
  async run(deps, now) {
    const { data, error } = await deps.db.rpc("due_payouts");
    if (error) throw new Error(error.message);
    const { payoutMinKobo } = await getPolicySettings(deps.db);
    let n = 0;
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
