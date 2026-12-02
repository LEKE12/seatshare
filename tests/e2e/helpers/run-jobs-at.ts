// Runs every job once at an explicit `now` (argv[2], ISO) against the local e2e stack.
// A separate tsx process (react-server condition so "server-only" imports resolve) because Playwright's loader does not resolve the "@/" alias inside src/.
import { readFileSync } from 'node:fs';

for (const line of readFileSync('.env.test', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m) process.env[m[1]] = m[2].replace(/^"|"$/g, '');
}

async function main() {
  const now = new Date(process.argv[2]);
  if (Number.isNaN(now.getTime())) throw new Error('usage: run-jobs-at <ISO time>');
  const { assertLocalSupabase, localServiceClient } = await import('../local-guard');
  assertLocalSupabase(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const db = localServiceClient();
  const { FakeNotifier } = await import('../../../src/features/notify/fake-notifier');
  const { FakePaymentProvider } = await import('../../../src/features/booking/payments/fake-provider');
  const { runJobs } = await import('../../../src/features/jobs/run');
  console.log(JSON.stringify(await runJobs({ db, notifier: new FakeNotifier(db), payments: new FakePaymentProvider(db) }, now)));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
