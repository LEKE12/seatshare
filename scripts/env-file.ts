import { existsSync, readFileSync } from "node:fs";

/**
 * Parses a dotenv file such as .env.local copied from .env.example. Blank lines and `# comment` lines are skipped.
 * `KEY=value   # comment` gives `value` (a # only starts a comment after whitespace, or as the first character of
 * the value); a quoted value ("..." or '...') is taken as-is up to its closing quote, so it may contain #.
 * A name with nothing but a comment after `=` reads as an empty string.
 */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/.exec(raw);
    if (!m) continue;
    const rest = m[2].trimStart();
    let value: string;
    const q = rest[0];
    if ((q === '"' || q === "'") && rest.indexOf(q, 1) > 0) {
      value = rest.slice(1, rest.indexOf(q, 1));
    } else if (rest.startsWith("#")) {
      value = "";
    } else {
      value = rest.replace(/\s+#.*$/, "").trimEnd();
    }
    out[m[1]] = value;
  }
  return out;
}

/** Copies a dotenv file's non-empty values into `target`, never overriding a variable that is already set. */
export function applyEnvFile(text: string, target: Record<string, string | undefined> = process.env): void {
  for (const [k, v] of Object.entries(parseEnvFile(text))) {
    if (v !== "" && target[k] === undefined) target[k] = v;
  }
}

/** Loads .env.local from the working directory, if present (real environment variables win). */
export function loadEnvLocal(): void {
  if (existsSync(".env.local")) applyEnvFile(readFileSync(".env.local", "utf8"));
}
