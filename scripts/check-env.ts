import { existsSync, readFileSync } from "node:fs";

// Loads .env.local if present (real environment variables win), then validates with src/lib/env.ts.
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
  try {
    // Importing env.ts runs parseEnv (and assertProductionSafe when APP_ENV=production).
    await import("../src/lib/env");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const detail = msg.replace(/^Invalid environment:\s*/, "").replace(/\.\s+Run '.*$/, "");
    console.error("Environment problems:");
    for (const p of detail.split(/;\s+/)) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log("OK");
}

void main();
