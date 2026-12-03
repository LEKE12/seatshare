import { existsSync, readFileSync } from "node:fs";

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
