import type { SupabaseClient } from "@supabase/supabase-js";
import type { PaymentProvider } from "@/features/booking/payments/provider";
import type { Notifier } from "@/features/notify/notifier";
import { expireRequestsJob } from "./expire-requests";
import { remindersJob } from "./reminders";
import { driverNoShowsJob } from "./driver-no-shows";
import { autoEndJob } from "./auto-end";
import { unconfirmedJob } from "./unconfirmed";
import { releaseJob } from "./release";
import { refundsJob } from "./refunds";
import { payoutsJob } from "./payouts";
import { invoicesJob, lowBalanceJob } from "./invoices";

export type JobDeps = {
  db: SupabaseClient;
  notifier: Notifier;
  payments: PaymentProvider;
};
export type Job = {
  name: string;
  run(deps: JobDeps, now: Date): Promise<number>;
}; // returns items processed

/** Later tasks append their jobs here, in run order. */
export const JOBS: Job[] = [
  expireRequestsJob,
  remindersJob,
  driverNoShowsJob,
  autoEndJob,
  unconfirmedJob,
  releaseJob,
  refundsJob,
  payoutsJob,
  invoicesJob,
  lowBalanceJob,
];

/** Runs each job in isolation: a failing job is logged (count 0) and the rest still run. */
export async function runJobs(
  deps: JobDeps,
  now: Date,
  jobs: Job[] = JOBS,
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  for (const job of jobs) {
    try {
      result[job.name] = await job.run(deps, now);
    } catch (e) {
      console.error(`job ${job.name} failed:`, e);
      result[job.name] = 0;
    }
  }
  return result;
}
