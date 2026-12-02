// Outcome messages travel in the URL as short codes only; text from the URL is never rendered.
const MESSAGES = [
  'Verify your identity to book.',
  "You can't book your own trip.",
  "This ride isn't available.",
  'There are no seats left in that period.',
  'Prices or seats changed. Please review again.',
  'This ride just filled up.',
  'You already have a seat on this ride.',
  'This ride has already left.',
  'Too close to departure to request this seat.',
  'Something went wrong, please try again.',
] as const;
const GENERIC = MESSAGES.length - 1;

export function codeForMessage(message: string): string {
  const i = MESSAGES.indexOf(message as (typeof MESSAGES)[number]);
  return `e${i === -1 ? GENERIC : i}`;
}

/** Unknown or tampered codes return undefined. */
export function messageForCode(code: string | undefined): string | undefined {
  const m = /^e(\d{1,2})$/.exec(code ?? '');
  return m ? MESSAGES[Number(m[1])] : undefined;
}
