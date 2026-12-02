import { existsSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

function loadEnvLocal(): void {
  if (!existsSync(".env.local")) return;
  for (const line of readFileSync(".env.local", "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && process.env[m[1]] === undefined)
      process.env[m[1]] = m[2].replace(/^"|"$/g, "");
  }
}

async function main(): Promise<void> {
  loadEnvLocal();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key)
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required",
    );
  const db = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  // Loaded after the env file so src/lib/env validates it. Only the fake providers exist so far.
  const { FakeNotifier } = await import("../src/features/notify/fake-notifier");
  const { FakePaymentProvider } =
    await import("../src/features/booking/payments/fake-provider");
  const { runJobs } = await import("../src/features/jobs/run");
  const result = await runJobs(
    {
      db,
      notifier: new FakeNotifier(db),
      payments: new FakePaymentProvider(db),
    },
    new Date(),
  );
  console.log(JSON.stringify(result));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
