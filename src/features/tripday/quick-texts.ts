// Client-safe: no server imports here.
export const QUICK_MESSAGES = {
  driver: ["I'm at the pickup", "2 minutes away", "Running 5 min late"],
  passenger: ["I'm at the pickup", "On my way", "Running 2 min late"],
} as const;

export function isQuickMessage(
  role: "driver" | "passenger",
  text: string,
): boolean {
  return (QUICK_MESSAGES[role] as readonly string[]).includes(text);
}
