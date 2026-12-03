import { loadEnvLocal } from "./env-file";

async function main(): Promise<void> {
  loadEnvLocal();
  // Loaded after the env file so src/lib/env validates it.
  const { buildJobDeps } = await import("../src/features/jobs/deps");
  const { runJobs } = await import("../src/features/jobs/run");
  const result = await runJobs(buildJobDeps(), new Date());
  console.log(JSON.stringify(result));
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
