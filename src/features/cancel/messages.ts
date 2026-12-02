// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
const MESSAGES = [
  "This booking can't be cancelled.",
  "This ride isn't available.",
  'This request is no longer waiting.',
  "This request isn't yours to decide.",
  'Something went wrong, please try again.',
] as const;
const GENERIC = MESSAGES.length - 1;

export function codeForMessage(message: string): string {
  const i = MESSAGES.indexOf(message as (typeof MESSAGES)[number]);
  return `e${i === -1 ? GENERIC : i}`;
}

/** Unknown or tampered codes return undefined. */
export function messageForCode(code: string | undefined): string | undefined {
  const m = /^e(\d)$/.exec(code ?? '');
  return m ? MESSAGES[Number(m[1])] : undefined;
}
