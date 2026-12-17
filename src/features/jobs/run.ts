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
import { purgeSearchEventsJob } from "./purge-search-events";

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
  purgeSearchEventsJob,
];

/** Stop starting new jobs after this long, so a slow provider cannot push the run past the route's 300 s limit. */
export const JOBS_BUDGET_MS = 240_000;

/**
 * Runs each job in isolation: a failing job is logged (count 0) and the rest still run. Once `budgetMs` has passed no
 * further job is started; the skipped ones are logged and left out of the result (the next run picks their work up,
 * since every job works from the database state).
 */
export async function runJobs(
  deps: JobDeps,
  now: Date,
  jobs: Job[] = JOBS,
  opts: { budgetMs?: number; clock?: () => number } = {},
): Promise<Record<string, number>> {
  const clock = opts.clock ?? (() => performance.now());
  const budgetMs = opts.budgetMs ?? JOBS_BUDGET_MS;
  const started = clock();
  const result: Record<string, number> = {};
  for (let i = 0; i < jobs.length; i++) {
    const job = jobs[i];
    if (clock() - started >= budgetMs) {
      console.warn(`jobs time budget (${Math.round(budgetMs / 1000)} s) used up; skipped: ${jobs.slice(i).map((j) => j.name).join(", ")}`);
      break;
    }
    try {
      result[job.name] = await job.run(deps, now);
    } catch (e) {
      console.error(`job ${job.name} failed:`, e);
      result[job.name] = 0;
    }
  }
  return result;
}
